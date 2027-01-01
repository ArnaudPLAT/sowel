# Recette Sowel : Volets et Velux

Identifiant `summer-comfort`, pour Sowel 1.109.0 ou plus récent (type d'équipement « Fenêtre »).

## Ce qu'elle fait

| Quoi                                       | Quand                                                                                                    | Jusqu'à                                                          |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Volets sud** à 20 %                      | soleil présent 10 min, 23 °C dedans et 20 °C dehors                                                      | soleil parti depuis 30 min, ou sous 22 °C dedans ou 18 °C dehors |
| **Volets nord ou abrités** à 50 %          | 30 °C dehors et plus chaud que dedans, ou soleil vu par leur propre capteur (mêmes conditions qu'au sud) | sous 28 °C dehors, plus frais dehors, ou nuit                    |
| **Velux : aération**                       | chaque jour dès 9 h, si les 15 min ne sont pas déjà faites                                               | 15 min d'ouverture                                               |
| **Velux : rafraîchissement**, jour et nuit | 24 °C dedans et au moins 2 °C de moins dehors (12 °C minimum dehors)                                     | 21 °C dedans, ou presque aussi chaud dehors                      |

Tous ces nombres se règlent dans le formulaire.

- **Profil du calendrier** : ne fonctionne que si le profil « Travail » est actif. Avec un autre, « Vacances » par exemple, elle referme les Velux qu'elle a ouverts, rend leur position aux volets et ne fait plus rien, aération comprise. Sowel ne lui dit pas quel profil est actif à l'installation : installez-la en profil Travail.
- **Soleil** : chaque volet suit sa propre luminosité s'il la remonte ; sinon la moyenne de sa façade ; sinon, au sud, la production solaire aux heures de la façade.
- **Volets** : la recette rend la position d'avant. Elle n'ouvre jamais un volet qu'elle n'a pas baissé.
- **Priorité aux gestes** : un volet ou un Velux qu'elle a bougé et que vous reprenez est laissé jusqu'au lendemain. L'aération du jour, si elle n'a pas encore eu lieu, se fait quand même.
- **Aération** : une seule ouverture par jour, sans nouvel essai si elle est interrompue.
- **Pluie** : les Velux s'en occupent. S'ils se referment ou restent en mode aération, l'aération du jour est considérée comme faite. Le rafraîchissement d'été, lui, reprend 1 h après s'il est encore utile, et s'arrête jusqu'au lendemain à la 4e fois. Une fermeture à la télécommande Velux ou dans l'app TaHoma lui paraît identique à la pluie ; pour arrêter le rafraîchissement d'un Velux jusqu'au lendemain, fermez-le depuis Sowel.
- **Mode aération** : reconnu jusqu'à 15 % d'ouverture affichée. Réglage avancé à relever si vos Velux affichent plus.
- **Mesure perdue** : pas de rafraîchissement sans température.
- Un Velux ouvert par vous n'est jamais refermé par la recette.

## Installation

Sur la machine qui fait tourner Sowel, un Raspberry Pi par exemple :

```
curl -fsSL https://codeload.github.com/ArnaudPLAT/sowel/tar.gz/refs/heads/recipe-summer-comfort | tar xz
sh sowel-recipe-summer-comfort/local/install.sh
```

Le script sauvegarde la base de Sowel, installe la recette et redémarre le conteneur `sowel`. Autre nom de conteneur, ou Sowel sans Docker : voir en tête de `local/install.sh`. Relancer les deux lignes met la recette à jour.

Ensuite, créez-la dans la page **Recettes** pendant que le profil de calendrier « Travail » est actif. Rangez dans « Volets nord ou abrités » ceux qui ne reçoivent jamais le soleil en direct, et les autres dans « Volets sud ».

## Limites

- Le vent n'est pas suivi.
- Si une commande échoue au moment où l'on désactive la recette, elle n'est pas renvoyée.
- Les Velux doivent être de type « Fenêtre » dans Sowel, et tous les équipements remonter et accepter une position.

## Développement

`npm install && npm run validate`. Lecture des positions et envoi des ordres adaptés de
[sowel-recipe-sunbath-shutters](https://github.com/mchacher/sowel-recipe-sunbath-shutters) (AGPL-3.0).
