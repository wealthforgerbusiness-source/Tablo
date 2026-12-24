param([switch]$Installer)
$ErrorActionPreference = 'Stop'
$dossier = Join-Path $env:LOCALAPPDATA 'TabloPont'
$fichierConfig = Join-Path $dossier 'config.json'
$script = Join-Path $dossier 'tablo-pont.ps1'
$raccourci = Join-Path ([Environment]::GetFolderPath('Startup')) 'TabloPont.lnk'
$arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""

function Stop-Pont {
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
    Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like "*$script*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
}

if ($Installer) {
  New-Item -ItemType Directory -Force $dossier | Out-Null
  $saisie = (Read-Host "Adresse de votre application (ex: https://monapp.onrender.com)").Trim()
  $uri = $null
  if (-not [Uri]::TryCreate($saisie, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne 'https') { throw 'Adresse invalide : elle doit commencer par https://' }
  $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  $octets = New-Object byte[] 12
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($octets)
  $code = -join ($octets | ForEach-Object { $alphabet[$_ % 32] })
  @{ origine = $uri.GetLeftPart([UriPartial]::Authority); code = $code } | ConvertTo-Json | Set-Content $fichierConfig -Encoding UTF8
  Stop-Pont
  Copy-Item $PSCommandPath $script -Force
  $lien = (New-Object -ComObject WScript.Shell).CreateShortcut($raccourci)
  $lien.TargetPath = 'powershell.exe'
  $lien.Arguments = $arguments
  $lien.WindowStyle = 7
  $lien.Save()
  Start-Process powershell.exe -ArgumentList $arguments -WindowStyle Hidden
  Write-Host "`nPont installe. Code d'appairage de ce PC : $code`n"
  exit
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Tiroir {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class Doc { public string Name; public string Output; public string Type; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinter(IntPtr h, int level, [In] Doc doc);
  [DllImport("winspool.drv")] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv")] static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int written);
  [DllImport("winspool.drv")] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv")] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv")] static extern bool ClosePrinter(IntPtr h);
  public static bool Ouvrir(string printer) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return false;
    try {
      var doc = new Doc { Name = "Tiroir Tablo", Type = "RAW" };
      if (StartDocPrinter(h, 1, doc) == 0) return false;
      try {
        StartPagePrinter(h);
        byte[] cmd = { 27, 112, 0, 25, 250 };
        int written;
        bool ok = WritePrinter(h, cmd, cmd.Length, out written) && written == cmd.Length;
        EndPagePrinter(h);
        return ok;
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@
Add-Type -AssemblyName System.Drawing

$config = Get-Content $fichierConfig -Raw -Encoding UTF8 | ConvertFrom-Json
$serveur = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), 9100
$serveur.Start()
$echecs = 0
$blocage = [DateTime]::MinValue

function Send-Reponse($flux, $statut, $objet, $cors) {
  $corps = [byte[]]@()
  if ($null -ne $objet) { $corps = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $objet -Compress)) }
  $tete = "HTTP/1.1 $statut`r`nContent-Type: application/json; charset=utf-8`r`nContent-Length: $($corps.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n"
  if ($cors) {
    $tete += "Access-Control-Allow-Origin: $($config.origine)`r`nVary: Origin`r`nAccess-Control-Allow-Methods: GET, POST`r`nAccess-Control-Allow-Headers: content-type, x-tablo-code`r`nAccess-Control-Allow-Private-Network: true`r`nAccess-Control-Allow-Local-Network: true`r`n"
  }
  $entete = [Text.Encoding]::ASCII.GetBytes("$tete`r`n")
  $flux.Write($entete, 0, $entete.Length)
  $flux.Write($corps, 0, $corps.Length)
}

while ($true) {
  $client = $serveur.AcceptTcpClient()
  try {
    $client.ReceiveTimeout = 2000
    $client.SendTimeout = 2000
    $flux = $client.GetStream()
    $tampon = New-Object byte[] 8192
    $lu = 0
    $fin = -1
    $longueur = 0
    $chrono = [Diagnostics.Stopwatch]::StartNew()
    while ($lu -lt $tampon.Length -and $chrono.ElapsedMilliseconds -lt 3000) {
      $n = $flux.Read($tampon, $lu, $tampon.Length - $lu)
      if ($n -le 0) { break }
      $lu += $n
      $texte = [Text.Encoding]::ASCII.GetString($tampon, 0, $lu)
      $fin = $texte.IndexOf("`r`n`r`n")
      if ($fin -ge 0) {
        if ($texte -match '(?im)^Content-Length:\s*(\d{1,4})\s*$') { $longueur = [int]$Matches[1] }
        if ($lu -ge $fin + 4 + $longueur) { break }
      }
    }
    if ($fin -lt 0 -or $lu -lt $fin + 4 + $longueur) { continue }
    $lignes = $texte.Substring(0, $fin) -split "`r`n"
    $methode, $chemin = ($lignes[0] -split ' ')[0, 1]
    $entetes = @{}
    foreach ($ligne in $lignes[1..($lignes.Length - 1)]) {
      $i = $ligne.IndexOf(':')
      if ($i -gt 0) { $entetes[$ligne.Substring(0, $i).Trim()] = $ligne.Substring($i + 1).Trim() }
    }
    if ($entetes['Host'] -cne '127.0.0.1:9100' -or $entetes['Origin'] -cne $config.origine) {
      Send-Reponse $flux '403 Forbidden' @{ error = 'Adresse non autorisee par le pont.' } $false
    } elseif ($methode -ceq 'OPTIONS') {
      Send-Reponse $flux '204 No Content' $null $true
    } elseif ([DateTime]::UtcNow -lt $blocage) {
      Send-Reponse $flux '429 Too Many Requests' @{ error = 'Trop de codes faux. Attendez une minute.' } $true
    } elseif ($entetes['X-Tablo-Code'] -cne $config.code) {
      $echecs++
      if ($echecs -ge 5) { $blocage = [DateTime]::UtcNow.AddMinutes(1); $echecs = 0 }
      Send-Reponse $flux '401 Unauthorized' @{ error = "Code d'appairage incorrect." } $true
    } else {
      $echecs = 0
      $imprimantes = @([Drawing.Printing.PrinterSettings]::InstalledPrinters | ForEach-Object { [string]$_ })
      if ($methode -ceq 'GET' -and $chemin -ceq '/imprimantes') {
        Send-Reponse $flux '200 OK' @{ printers = $imprimantes } $true
      } elseif ($methode -ceq 'POST' -and $chemin -ceq '/ouvrir') {
        $demande = [Text.Encoding]::UTF8.GetString($tampon, $fin + 4, $longueur) | ConvertFrom-Json
        if ($imprimantes -ccontains $demande.printer -and [Tiroir]::Ouvrir($demande.printer)) {
          Send-Reponse $flux '200 OK' @{ ok = $true } $true
        } else {
          Send-Reponse $flux '502 Bad Gateway' @{ error = "Impossible d'envoyer la commande a l'imprimante." } $true
        }
      } else {
        Send-Reponse $flux '404 Not Found' @{ error = 'Introuvable.' } $true
      }
    }
  } catch {
  } finally {
    $client.Close()
  }
}
