const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const toggle = $('#nav-toggle');
const drawer = $('#nav-drawer');
const backdrop = $('#nav-backdrop');
function setOpen(open) {
  drawer.classList.toggle('is-open', open);
  backdrop.classList.toggle('is-open', open);
  document.body.classList.toggle('nav-locked', open);
  toggle.setAttribute('aria-expanded', String(open));
  if (open) setTimeout(() => $('#nav-close').focus(), 50);
}
toggle.addEventListener('click', () => setOpen(true));
$('#nav-close').addEventListener('click', () => { setOpen(false); toggle.focus(); });
backdrop.addEventListener('click', () => setOpen(false));
$$('.h-nav a').forEach((a) => a.addEventListener('click', () => setOpen(false)));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
window.matchMedia('(min-width: 861px)').addEventListener('change', () => setOpen(false));

const ticket = $('[data-ticket]');
if (!still) {
  setInterval(() => {
    const step = (Number(ticket.dataset.step) + 1) % 4;
    ticket.dataset.step = step;
    ticket.querySelector('[data-status]').textContent = ['Reçue', 'En cours', 'Prête', 'Servie'][step];
  }, 2200);
}

const roles = $('.h-roles');
const tabs = $$('.h-tabs button');
const panels = $$('.h-panels article');
let current = 0;
let timer = null;
function show(i) {
  current = i;
  tabs.forEach((t, n) => t.setAttribute('aria-pressed', String(n === i)));
  panels.forEach((p, n) => p.classList.toggle('is-on', n === i));
}
tabs.forEach((t, i) => t.addEventListener('click', () => {
  clearInterval(timer);
  roles.classList.remove('is-auto');
  show(i);
}));
if (!still) {
  roles.classList.add('is-auto');
  timer = setInterval(() => show((current + 1) % tabs.length), 5000);
}

if (!still && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries) => {
    entries.filter((e) => e.isIntersecting).forEach((e) => {
      e.target.classList.remove('js-reveal');
      observer.unobserve(e.target);
    });
  }, { threshold: 0.12 });
  $$('.h-section').forEach((s) => { s.classList.add('h-reveal', 'js-reveal'); observer.observe(s); });
}

let installPrompt = null;
const installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const buttons = $$('[data-install]');
const help = $('#install-help');
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
function markInstalled() {
  buttons.forEach((b) => { b.hidden = true; });
  help.textContent = 'Tablo est installée sur cet appareil.';
}
window.addEventListener('appinstalled', markInstalled);
if (installed) markInstalled();
buttons.forEach((b) => b.addEventListener('click', async () => {
  if (installPrompt) {
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    return;
  }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  help.textContent = ios
    ? 'Sur iPhone ou iPad : ouvrez cette page dans Safari, touchez Partager, puis « Sur l’écran d’accueil ».'
    : 'Ouvrez le menu de votre navigateur, puis choisissez « Installer l’application » ou « Ajouter à l’écran d’accueil ».';
  $('#installer').scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
}));
