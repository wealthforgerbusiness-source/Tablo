# Tablo

SaaS PWA multi-restaurants : menu par QR code, commandes en temps réel, caisse du jour, abonnements payés par SasPay.

Pile : Supabase (base, authentification, photos), Node.js et Express sur Render, SasPay, GitHub. Le site (dossier `public`) est servi par le même service Render que l'API.

## 1. Structure du dépôt GitHub

    .gitignore
    README.md
    supabase/schema.sql
    server/package.json
    server/.env.example
    server/server.js
    public/index.html
    public/client.js
    public/app.html
    public/staff.js
    public/admin.html
    public/admin.js
    public/core.js
    public/style.css
    public/manifest.json
    public/sw.js
    public/favicon.ico
    public/icons/  (13 images PNG du logo)

Ne mettez jamais de fichier `.env` sur GitHub. Le fichier `.gitignore` l'exclut.

Ajoutez cette ligne à la fin de `server/.env.example` (laissez-la vide si vous ne voulez que le dollar) :

    CDF_PER_USD=

## 2. Supabase

Le projet `tablo` est déjà créé (région eu-west-3) et le schéma est appliqué : tables, règles de sécurité, fonctions et stockage des photos. Si vous devez le refaire dans un autre projet, ouvrez SQL Editor, collez `supabase/schema.sql`, puis le bloc `extend_subscription` ajouté à la fin du fichier, et lancez-les.

Réglages à faire dans le tableau de bord Supabase :

1. Authentication, Sign In / Providers, Email : désactivez "Allow new users to sign up". Les comptes sont créés uniquement par le serveur.
2. Authentication, Sign In / Providers, Email : activez la protection contre les mots de passe compromis si votre offre la propose.
3. Project Settings, API Keys : copiez l'adresse du projet, la clé publique (anon ou publishable) et la clé `service_role`. La clé `service_role` donne tous les droits : elle va seulement dans Render, jamais dans GitHub.

## 3. Render

1. New, Web Service, choisissez votre dépôt GitHub.
2. Root Directory : `server`
3. Build Command : `npm install`
4. Start Command : `npm start`
5. Health Check Path : `/health`
6. Instance : une seule (les limites de débit et les sessions administrateur sont en mémoire).
7. Environment, ajoutez ces variables :

| Variable | Valeur |
|---|---|
| NODE_ENV | production |
| APP_URL | adresse de votre service Render, en https, sans / à la fin |
| SUPABASE_URL | adresse du projet Supabase |
| SUPABASE_ANON_KEY | clé publique Supabase |
| SUPABASE_SERVICE_ROLE_KEY | clé service_role Supabase |
| SASPAY_API_KEY | sk_test_... pour commencer, sk_live_... ensuite |
| SASPAY_WEBHOOK_SECRET | signing_secret du webhook SasPay |
| SUPERADMIN_EMAILS | vos deux e-mails, séparés par une virgule |
| TOTP_ENCRYPTION_KEY | chaîne aléatoire de 64 caractères |
| ADMIN_SESSION_SECRET | autre chaîne aléatoire de 64 caractères |
| CDF_PER_USD | facultatif : taux, par exemple 2800 |

Pour générer une chaîne aléatoire : `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

Gardez `TOTP_ENCRYPTION_KEY` : si vous la changez, les administrateurs devront réactiver leur double authentification.

## 3 bis. Premier démarrage

Ouvrez les journaux Render. Le message `serveur_demarre` confirme que tout est configuré. Un message `variable_environnement_invalide` donne le nom de la variable manquante.

## 4. SasPay

1. Tableau de bord SasPay (app.saspay.me), Développeur : créez une clé `sk_test_...` et mettez-la dans `SASPAY_API_KEY`.
2. Créez un webhook : adresse `APP_URL/api/webhooks/saspay`, événements `transaction.success` et `transaction.failed`.
3. Copiez le `signing_secret` tout de suite (il n'est affiché qu'une fois) dans `SASPAY_WEBHOOK_SECRET`.
4. Envoyez l'événement `webhook.test` depuis le tableau de bord : le serveur doit répondre 200.
5. Faites un premier paiement de test, puis passez à `sk_live_...` avec un petit montant réel.

Le serveur ne prolonge jamais un abonnement sur la seule foi du webhook : il interroge SasPay (statut de la session, puis vérification du paiement) et ne prolonge que sur `SUCCESS`, une seule fois.

## 5. Comptes administrateur

1. Ouvrez `APP_URL/admin.html`, "Créer mon compte administrateur", avec une adresse de `SUPERADMIN_EMAILS`.
2. Faites-le tout de suite après le déploiement pour vos deux adresses : le premier arrivé choisit le mot de passe.
3. Connectez-vous, scannez le QR code avec une application d'authentification, saisissez le code : la double authentification est activée.

## 6. Checklist de tests

Les tests marqués (auto) ont été exécutés pendant le développement dans un navigateur simulé et sur la base. Les tests marqués (à faire) demandent votre déploiement réel.

- Inscription d'un restaurant : (auto) création du compte, du restaurant en attente, du menu vide ; (à faire) sur Render.
- Validation par l'admin : (auto) acceptation avec jours d'essai ; (à faire) réelle.
- Menu et photos : (auto) édition, enregistrement, prix normalisés ; (à faire) envoi réel d'une photo vers Supabase.
- QR code et commande : (auto) jeton retiré de l'adresse, commande envoyée sans prix, total recalculé par le serveur ; (à faire) scan réel avec un téléphone.
- Livraison : (auto) préparation, livrée, table payée, caisse du jour ; (à faire) à deux appareils en temps réel.
- Paiement d'abonnement : (à faire) paiement test SasPay complet.
- Période de grâce : (auto) bandeau orange, actions actives.
- Blocage : (auto) bandeau rouge, données visibles, actions désactivées ; le serveur refuse aussi toute écriture.
- Webhook : (auto) signature, horodatage, doublons ; (à faire) événement `webhook.test` réel.
- Fonctions SQL : (auto) commande, caisse, prolongation, état d'abonnement, menu public réservé aux restaurants acceptés.

## 7. Sécurité : vérification point par point

- Aucun secret dans le front : le navigateur ne reçoit que l'adresse Supabase et la clé publique.
- Écritures : le navigateur lit seulement (règles Supabase) ; toute écriture passe par le serveur, qui vérifie le jeton, le rôle, le restaurant et l'abonnement.
- Prix et totaux recalculés par le serveur depuis le menu.
- Serveur : helmet, CORS limité à votre domaine, limitation de débit renforcée (commandes, inscription, connexion, invitations, administration), validation stricte (zod), requêtes limitées en taille, erreurs sans détails internes, journaux sans données sensibles.
- Commande : jeton de table, restaurant actif, plafonds par table et par minute, quantités bornées.
- Administration : jeton Supabase, rôle, double authentification maison (otplib) avec secret chiffré, session de 30 minutes, 5 essais puis blocage de 15 minutes.
- Front : jamais de `innerHTML` avec des données, aucun script ni style en ligne, politique de sécurité stricte, HTTPS forcé, pas d'encadrement dans une autre page.
- Photos : lien d'envoi signé à courte durée, JPG, PNG ou WebP, 2 Mo maximum, dossier par restaurant, rôle vérifié avant de signer.
- Service worker : seulement les fichiers statiques, jamais l'API ni l'authentification.

## 8. Failles et limites restantes (regard d'attaquant)

1. Pas d'anti-robot (Cloudflare Turnstile abandonné) : un attaquant qui possède un vrai QR code peut envoyer jusqu'à 3 commandes par minute pour cette table, 10 par minute et par adresse. Si des abus apparaissent : ajoutez un anti-robot ou un code de table tournant.
2. Limites de débit, défis 2FA et sessions administrateur gardés en mémoire : ils se réinitialisent au redémarrage de Render et ne se partagent pas entre plusieurs instances. Gardez une seule instance.
3. Les comptes sont créés sans confirmation d'e-mail : n'importe qui peut inscrire un faux e-mail (limité à 5 inscriptions par heure et par adresse IP). La validation par l'administrateur protège les restaurants.
4. Première inscription administrateur : tant qu'une adresse de `SUPERADMIN_EMAILS` n'a pas créé son compte, quelqu'un connaissant cette adresse pourrait le faire à sa place. Créez les deux comptes immédiatement.
5. Pas de réinitialisation de mot de passe par e-mail : à ajouter plus tard avec un service d'envoi d'e-mails.
6. Les photos du menu sont publiques par lien (noms aléatoires, non devinables), nécessaire pour l'affichage chez les clients.
7. Le paiement SasPay n'a pas été testé avec une vraie clé : la lecture de la réponse suit la documentation, mais le premier paiement test reste à vérifier. En cas d'écart de montant ou de devise, le paiement est signalé dans le journal et l'administrateur peut utiliser "Marquer comme payé".
8. Les jours de caisse suivent l'heure de Kinshasa (UTC+1).
9. Supabase gratuit met un projet inactif en pause après une semaine, et Render gratuit s'endort : le premier chargement peut durer environ 30 secondes.
10. Mettez à jour les dépendances régulièrement (`npm audit` dans le dossier `server`).
