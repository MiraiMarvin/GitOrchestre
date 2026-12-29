# GitOrchestre

Extension VS Code qui regroupe dans la barre latérale **tes pull requests GitHub ouvertes** et **les reviews qu'on t'a demandées**, sur tous tes dépôts.

## Fonctionnalités

- **Deux sections** : « Reviews demandées » et « Mes PR », triées de la plus récente à la plus ancienne (dernière mise à jour).
- **Une carte par PR** avec une couleur par dépôt. Chaque carte affiche le titre, le début de la description, la branche, l'auteur, les lignes ajoutées et supprimées, et la date de mise à jour.
- **Pastille d'état** :

  | Pastille | Signification |
  |---|---|
  | ✓ vert | Prête à merger |
  | ✕ rouge | Tests en échec |
  | ! rouge | Conflits à résoudre |
  | … orange | Tests en cours |
  | ↺ orange | Changements demandés |
  | ◷ gris | En attente de review |
  | ✎ gris | Brouillon |

- **Commentaires non résolus** : nombre de fils de discussion encore ouverts sur chaque PR.
- **Rappel** : une cloche dans la barre d'état et un badge sur l'icône indiquent combien de reviews t'attendent.
- **🔔 Relancer les code owners** : renvoie la demande de review aux code owners encore en attente sur tes PR.
- **Clic sur le titre** : ouvre la PR sur GitHub.
- **Ouvrir le dossier local** : retrouve le clone du dépôt sur ta machine et l'ouvre dans une nouvelle fenêtre.

## Installation

```bash
git clone <url-du-repo> && cd GitOrchestre
npm install
npm run compile
npx @vscode/vsce package --allow-missing-repository --skip-license
code --install-extension gitorchestre-0.0.1.vsix
```

Recharge VS Code, puis clique sur l'icône GitOrchestre dans la barre de gauche. La première fois, VS Code te demande de te connecter avec ton compte GitHub.

## Réglages

| Réglage | Défaut | Rôle |
|---|---|---|
| `gitorchestre.rootFolder` | `~` | Dossier parcouru (3 niveaux) pour retrouver les clones locaux |
| `gitorchestre.refreshMinutes` | `5` | Intervalle de rafraîchissement, en minutes |

## Permissions

L'extension utilise le compte GitHub déjà connecté à VS Code, avec les droits `repo` et `read:org`. Elle ne contacte que `api.github.com`.

## Développement

```bash
npm install
npm run watch
```

Puis appuie sur F5 dans VS Code pour ouvrir une fenêtre de test avec l'extension.

## Licence

[MIT](LICENSE)
