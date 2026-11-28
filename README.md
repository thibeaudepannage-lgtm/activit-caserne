# 🚒 Activités – Centre de secours (GitHub Pages + Google Sheets)

Application mobile des sapeurs-pompiers pour enregistrer les activités et les heures de chaque agent,
**même sans réseau**, avec synchronisation automatique et espace chef de centre (bilans PDF / Excel).

* **Les pages** (ce dépôt) sont hébergées gratuitement par **GitHub Pages**.
* **Les données** sont centralisées dans un **tableau Google Sheets** du centre, via un petit script Google (`apps-script/Code.gs`).

Adresse de l'application une fois publiée : **https://thibeaudepannage-lgtm.github.io/activit-caserne/**

---

## Installation (environ 15 minutes, une seule fois)

### Étape 1 – Créer la base de données Google Sheets

1. Avec le compte Google du centre, ouvrez https://sheets.google.com et créez un **tableau vide**.
   Nommez-le par exemple « Activités CIS ».
2. Dans ce tableau : menu **Extensions > Apps Script**.
3. Effacez le contenu de l'éditeur, puis **copiez-collez tout le fichier** [`apps-script/Code.gs`](apps-script/Code.gs).
   Cliquez sur l'icône **Enregistrer** 💾.
4. En haut, dans la liste des fonctions, choisissez **`installer`** puis cliquez sur **Exécuter**.
   * Google demande une autorisation : *Examiner les autorisations* > choisissez votre compte >
     *Paramètres avancés* > *Accéder au projet (non sécurisé)* > *Autoriser*.
     (Le message « non sécurisé » s'affiche pour tout script personnel non publié par Google : c'est normal.)
   * En bas, le **journal d'exécution** affiche le **MOT DE PASSE DU CHEF DE CENTRE**. **Notez-le.**
   * Le tableau contient maintenant les onglets *Agents, Categories, Activites, Signalements, Journal, Synchro, Parametres*.
5. En haut à droite : **Déployer > Nouveau déploiement**.
   * Roue dentée « Sélectionner le type » > **Application Web**.
   * *Exécuter en tant que* : **Moi**.
   * *Qui a accès* : **Tout le monde**.
   * Cliquez sur **Déployer**, puis **copiez l'URL de l'application Web** (elle se termine par `/exec`).

> « Tout le monde » est nécessaire pour que les téléphones puissent envoyer les activités. Les données restent protégées :
> rien n'est accessible sans le code du centre (contenu dans le QR code), le code PIN de l'agent ou le mot de passe du chef de centre.

### Étape 2 – Indiquer l'adresse du script dans le site

1. Sur GitHub, ouvrez le fichier **`config.js`** de ce dépôt, cliquez sur le crayon ✏️ (*Edit*).
2. Remplacez `COLLEZ_ICI_L_URL_DE_VOTRE_SCRIPT_GOOGLE` par l'URL copiée à l'étape 1 (gardez les guillemets) :

   ```js
   API_URL: 'https://script.google.com/macros/s/AKfy.............../exec',
   ```

3. Cliquez sur **Commit changes**.

### Étape 3 – Publier le site avec GitHub Pages

1. Dans le dépôt : **Settings > Pages**.
2. *Source* : **Deploy from a branch** ; *Branch* : **main**, dossier **/ (root)** ; **Save**.
3. Après 1 à 2 minutes, le site est en ligne : https://thibeaudepannage-lgtm.github.io/activit-caserne/

### Étape 4 – Première configuration par le chef de centre

1. Ouvrez https://thibeaudepannage-lgtm.github.io/activit-caserne/#/admin et connectez-vous avec le mot de passe de l'étape 1.
2. **Réglages** : changez le mot de passe, saisissez le nom du centre (ex. « CIS Épieds-en-Beauce »), puis **imprimez le QR code**
   et affichez-le dans le centre.
3. **Personnel** : ajoutez les vrais agents avec un code PIN initial (4 à 6 chiffres) ; désactivez puis supprimez les agents fictifs
   *DÉMO / ESSAI / TEST* (code PIN 1234, prévus pour les essais).
4. **Activités** : ajoutez, renommez, réordonnez ou masquez les catégories ; supprimez celles qui n'ont jamais été utilisées.

---

## Utilisation par les agents

1. Scanner le QR code du centre → l'application s'ouvre.
2. Choisir son nom, taper son code PIN.
3. **NOUVELLE ACTIVITÉ** : toucher une ou plusieurs activités, indiquer début/fin de chacune → **VALIDER**.
4. **MON HISTORIQUE** : mois par mois, total, détail par catégorie, statut de synchronisation.
5. Installer sur l'écran d'accueil : Android → bouton « Installer l'application » ou menu ⋮ ;
   iPhone → *Partager* > *Sur l'écran d'accueil* (si l'application installée demande le **code du centre**, il est écrit sous le QR code).

**Sans réseau** : la toute première ouverture nécessite Internet. Ensuite, tout fonctionne en mode avion ; les activités sont
gardées sur le téléphone (« En attente de synchronisation ») et envoyées automatiquement au retour du réseau, sans doublon.

---

## Mettre à jour l'application

* **Le site** : modifiez les fichiers sur GitHub ; pensez à changer `VERSION` dans `sw.js` (ex. `v2.0.1`) pour que les téléphones
  téléchargent la nouvelle version (un bandeau « Nouvelle version disponible » apparaît).
* **Le script Google** : collez la nouvelle version de `Code.gs`, enregistrez, puis **Déployer > Gérer les déploiements** >
  ✏️ > *Version* : **Nouvelle version** > *Déployer*. L'URL ne change pas.

## Dépannage

| Problème | Solution |
|---|---|
| « L'adresse du serveur n'est pas configurée » | Étape 2 : vérifiez `config.js`. |
| « Code du centre invalide » | Rescannez le QR code (il a peut-être été régénéré). |
| Mot de passe chef de centre perdu | Dans l'éditeur Apps Script, exécutez la fonction **`reinitialiserMotDePasse`** : le nouveau mot de passe s'affiche dans le journal. |
| Erreur après modification du script | Avez-vous redéployé une **nouvelle version** ? |
| Le site n'a pas changé | Attendez 2 minutes, rechargez ; vérifiez `VERSION` dans `sw.js`. |

## Sécurité et données personnelles

* Code PIN personnel : il n'est jamais envoyé ni stocké en clair (empreinte PBKDF2 calculée sur le téléphone).
  Un code à 4 chiffres empêche de saisir au nom d'un collègue ; utilisez 6 chiffres pour une protection plus forte.
* Chaque agent ne voit que ses propres activités ; seul le chef de centre voit tout. Toutes les corrections sont tracées (onglet *Journal*).
* Les données sont stockées dans le Google Drive du compte qui possède le tableau : ne partagez pas ce tableau, et faites valider
  ce traitement par votre SDIS / collectivité (registre RGPD). Ne saisissez aucune donnée opérationnelle ni information sur les victimes.
* Sauvegarde : *Fichier > Historique des versions* (automatique) et *Fichier > Créer une copie* régulièrement.
* Évitez de modifier les onglets à la main : passez par l'espace chef de centre, qui trace les modifications.

## Contenu du dépôt

```
index.html, config.js, manifest.webmanifest, sw.js   Application (PWA installable, hors connexion)
css/  js/  img/  icons/                                Styles, écrans, logo, icônes
vendor/                                                jsPDF, autoTable, SheetJS, qrcode-generator (licences MIT/Apache)
apps-script/Code.gs                                    Serveur central à coller dans Google Apps Script
```
