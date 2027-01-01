# Reprise du travail

Recette Sowel `summer-comfort` (« Volets et Velux »), version 0.1.0. Répondre en français, simplement.
README.md décrit le comportement. Ce dépôt est public : ne pas y écrire l'adresse, la disposition de la maison, ni d'identifiants.

## État

- Testée sur une maison simulée, et chargée dans un Sowel 1.114 neuf. Jamais essayée sur de vrais volets.
- Reste à faire : l'installer sur le Raspberry Pi, créer l'instance, surveiller son journal.

## Installer sur le Raspberry Pi depuis ce PC

1. Demander l'adresse SSH du Raspberry Pi si elle n'est pas connue.
2. En lecture seule d'abord : version de Sowel (1.109 minimum), nom du conteneur (`docker ps`) ou dossier.
3. Copier `manifest.json package.json dist local` sur le Pi, puis y lancer `sh local/install.sh` (options en tête du script). Il sauvegarde la base et redémarre Sowel : prévenir avant.
4. Vérifier dans les journaux de Sowel « External recipe registered » avec `summer-comfort`.
5. Créer l'instance avec l'utilisateur, le profil de calendrier « Travail » étant actif.

## À vérifier sur place

- Les volets solaires remontent-ils une `luminosity` ? Sinon, choisir la production solaire comme mesure du soleil.
- Les Velux sont-ils de type « Fenêtre », et quelle position affichent-ils en mode aération ? (`ventModeMax`, 15 %, maximum 20)
- Le profil du calendrier s'appelle-t-il « Travail » ?

## Décisions de l'utilisateur

- Aération : 15 min par jour, une seule tentative. Le rafraîchissement d'été, lui, réessaie 1 h après une averse.
- La pluie est gérée par les Velux, qui passent seuls en mode aération : pas de pluviomètre.
- Inactive hors du profil « Travail », aération comprise.

## Code

`npm ci && npm run validate`. `src/decide.ts` : règles pures. `src/runner.ts` : exécution. `src/form.ts` : formulaire.
`dist/` est versionné dans cette branche pour que le Pi n'ait rien à compiler : le reconstruire à chaque changement.
Un dépôt dédié `ArnaudPLAT/sowel-recipe-summer-comfort` (celui du manifeste) permettrait l'installation et les mises à jour depuis Sowel.
