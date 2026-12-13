# VALENT1 Streaming

Une app de streaming en Expo / React Native (iOS, Android et web).
Lecteur HLS custom, téléchargements hors-ligne, favoris et historique,
et tu peux ajouter tes propres flux (.m3u8 / .mp4) directement dans l'app.

Le projet tourne tout seul en local : par défaut il y a un petit catalogue
de démo avec des flux publics de test, aucun compte ni serveur requis.
Si tu veux la synchro entre appareils, il y a un backend PocketBase
optionnel dans `server/`.

> C'est un template pour lire des flux que tu as le droit de diffuser.
> Ramène ton propre catalogue.

## Captures

<p>
  <img src="assets/screenshots/home.png" alt="Accueil" width="200">
  <img src="assets/screenshots/detail.png" alt="Fiche détail et épisodes" width="200">
  <img src="assets/screenshots/catalog.png" alt="Catalogue et recherche" width="200">
  <img src="assets/screenshots/sources.png" alt="Ajouter ses propres sources" width="200">
</p>

Captures faites depuis le build web, en taille téléphone, avec un catalogue rempli.

## Lancer le projet

```bash
git clone https://github.com/valthvn/valent1-streaming.git
cd valent1-streaming
npm install
cp .env.example .env
npm start
```

`npm run web` lance la même interface dans le navigateur.
Pour les tests : `npm run typecheck`, `npm test` et `npm run test:server`.

## Configuration

Tout se règle dans `.env` (voir `.env.example`), et tout est optionnel :

- `EXPO_PUBLIC_API_URL` : URL du backend PocketBase. Vide = mode invité, tout reste sur l'appareil.
- `EXPO_PUBLIC_CATALOG_URL` : adresse où sont hébergés `catalog.json` et `manifest.json`. Par défaut : `<API_URL>/catalog`.
- `EXPO_PUBLIC_HLS_PROXY_URL` : proxy de réparation HLS optionnel (voir `server/hls`).
- `EXPO_PUBLIC_TMDB_READ_TOKEN` : token TMDB en lecture seule, pour les tendances et les images d'épisodes.

Attention : les valeurs `EXPO_PUBLIC_*` finissent dans le binaire de l'app.
N'y mets que des tokens en lecture seule.

## Ton propre catalogue

Deux options : modifier la démo dans `src/data/demoCatalog.ts`,
ou héberger ton catalogue ailleurs. Dans le deuxième cas, mets un
`catalog.json` et un `manifest.json` sur ton serveur :

```json
{ "schemaVersion": 1, "version": "<sha256 de catalog.json>", "count": 42, "updatedAt": "2026-01-01T00:00:00Z" }
```

Chaque entrée doit correspondre au type `MediaItem` dans `src/types/media.ts`.
Pour vérifier un catalogue avant publication :
`node scripts/validate-catalog.cjs <fichier ou URL>`.

## Backend optionnel

`server/` contient un stack Docker prêt à déployer : PocketBase
(comptes + synchro), Caddy devant (HTTPS auto), et un petit proxy HLS
qui ne récupère que les domaines que tu autorises.
La marche à suivre est dans [server/README.md](server/README.md).

## Build

- EAS Build : crée d'abord ton propre projet Expo, puis `eas build --profile preview`
  (aucun identifiant de projet n'est commité ici, exprès).
- IPA iOS non signé, sans compte Apple Developer : lance le workflow
  **iOS unsigned IPA** dans l'onglet Actions, il dépose un `.ipa` en artifact.

Avant de publier ta propre version, change le nom, l'icône et les
identifiants (`bundleIdentifier` / `android.package`) dans `app.json`.

## Structure du projet

```
App.tsx                  point d'entrée, navigation par onglets, lecteur et fiche en plein écran
src/api/                 http, pocketbase, tmdb, résolution HLS, téléchargements HLS
src/components/          accueil, détail, recherche, profil, lecteur vidéo
src/constants/           thème et configuration (depuis .env)
src/data/                catalogue de démo, validation/cache du catalogue distant
src/downloads/           téléchargements hors-ligne
src/hooks/               auth, favoris, historique, recherche vocale…
src/playback/            pistes audio/sous-titres, progression, orientation
src/storage/             stockage local (favoris, historique, sources ajoutées)
src/sync/                synchro de compte optionnelle
server/                  backend optionnel (PocketBase, Caddy, proxy HLS)
tests/                   tests JS (node:test) et Python
```

Les tokens visuels (couleurs, polices, espacements) sont dans
`src/constants/theme.ts`, documentés dans [docs/design-system.md](docs/design-system.md).

## Contribution

Les issues et les PR sont bienvenues, voir [CONTRIBUTING.md](CONTRIBUTING.md).
Pour une faille de sécurité, passe par les GitHub Security Advisories
plutôt qu'une issue publique, voir [SECURITY.md](SECURITY.md).

## Licence

MIT, voir [LICENSE](LICENSE). Les flux de démo sont des streams de test
publics (Apple, Mux, Unified Streaming) ; les affiches de la démo sont
volontairement vides.
