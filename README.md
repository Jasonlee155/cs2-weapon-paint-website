# CS2 Weapon Paints Website

React + Vite with a TypeScript/Hono API for Node.js and Cloudflare Workers. The API is JSON REST under `/api/v1`; it keeps the [CounterStrikeSharp Weapon Paint plugin](https://github.com/Nereziel/cs2-WeaponPaints/tree/main/server) MySQL schema and equipment formats. QR plugin migration is intentionally a separate change.

Educational / hobby project. Not affiliated with Valve, Steam, or Counter-Strike. Use on your own servers at your own risk.

Based on and extended from [Nereziel/cs2-WeaponPaints](https://github.com/Nereziel/cs2-WeaponPaints) (weapon/sticker/keychain data and images).

## Demo

Live demo: [https://skins.vxh.pl/](https://skins.vxh.pl/)

## Screenshots

Screenshots live in the repo under [`readme/`](readme/) so they stay with the project.

### Steam login

![Steam login](readme/00-steam-login.png)

### Language picker

![Language picker](readme/10-language-picker.png)

### Choose team

![Choose team](readme/01-choose-team.png)

### Weapon categories and cards

![Weapon categories](readme/02-weapon-categories.png)

### Skin customizer (2D)

![Skin customizer 2D](readme/03-skin-customizer-2d.png)

### Skin customizer (3D, beta)

![Skin customizer 3D](readme/04-skin-customizer-3d.png)

### Saved loadouts

![Loadouts panel](readme/05-loadouts-panel.png)

### Full loadout (T + CT)

![Full loadout](readme/06-full-loadout.png)

### Stickers (size and position)

![Choose stickers](readme/07-choose-stickers.png)

### Keychains

![Choose keychain](readme/08-choose-keychain.png)

### Knives

![Knives](readme/09-knives.png)

## Features

- Steam OpenID login; skins stored per SteamID
- Separate loadouts for T and CT
- Skins: paint, wear, seed, nametag, StatTrak
- Stickers (5 slots, 5th beta): offsets, scale, rotation, wear
- Keychains with X/Y offsets
- Knives, agents, gloves
- Named saved loadouts (team or both); optional public copy
- Full loadout view: compare T/CT, reset skin/team/both
- Optional beta 3D preview (`BETA_3D`)
- i18n: English, Polish, German, French, Russian, Ukrainian, Simplified Chinese
- PWA-ready frontend assets

## V2 setup

Use Node.js 24 and pnpm 10.33.0. From the repository root:

```sh
pnpm install --frozen-lockfile
cp .env.example .env
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Save the generated value as `SESSION_SECRET` in `.env`. Set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS`, `STEAM_API_KEY` and the game plugin's existing `GAME_SERVER_API_KEY`. The game integration is disabled when that key is empty. Keep secrets private. For local development use `DOMAIN_NAME=http://localhost:5173`.

For remote Node-to-MySQL connections use `DB_SSL=true` and, for a private CA, `DB_SSL_CA` (PEM with `\n` separators). For a trusted local network using `caching_sha2_password` without TLS, set `DB_SERVER_PUBLIC_KEY` to the database server's trusted **public** PEM instead. This pins authentication only; it does not encrypt queries. For deployed Workers, configure database TLS on Hyperdrive itself.
- **Existing V1 database:** point V2 at the same database. No automatic DDL runs on startup or during requests. Existing sessions and unconsumed QR links do not transfer: sign in or issue a fresh QR. Back up the database before changing production software.
- **Fresh database:** create an empty MySQL database, then run `pnpm db:init` once. `api/schema.sql` creates only missing tables, never alters existing ones. Older installations lacking V1 columns must be upgraded to the V1 schema before switching.
- **Assets:** run `pnpm images:mirror` once for local images before building, or supply a hosted `ASSET_BASE_URL` serving the same `/img/` paths for production. Keep the catalog and assets at the same version. Optional `BETA_3D=true`; set `VITE_WP3D_ASSET_BASE` at build time to serve models and textures from your own authorized mirror.

```sh
pnpm dev                     # Vite :5173, Hono :8080
pnpm build                   # TypeScript and optimized web assets
pnpm start                   # Node serves dist/ and the API on :8080
```

For a production build, set `DOMAIN_NAME` to the browser's exact HTTPS origin (including a non-default port). The browser and API use the same origin. Node binds to loopback by default; set `HOST=0.0.0.0` when running inside a container. `GET /api/` checks liveness and `GET /api/ready` checks access to the player skins table.

The signed HttpOnly session cookie contains a SteamID and an absolute expiry (`SESSION_LIFETIME`, default 30 days). Logout removes the browser cookie; rotate the shared `SESSION_SECRET` to invalidate all sessions and pending QR links. This mode has no per-device server-side revocation. Node uses per-process request limits (`API_RATE_LIMIT`, `API_RATE_WINDOW`); configure a shared edge policy when scaling horizontally.

## Docker Compose

Use Docker Engine with the Compose plugin. Copy `.env.example` to `.env` on a fresh installation only. Set `DOMAIN_NAME` to the public HTTPS origin and use a MySQL host reachable **from the container**. No database container is started. All deployment modes share `compose.app.yml`; keep it next to your chosen Compose file. **Docker builds no longer download or contain game catalog images.** Choose a local image pack or an HTTPS asset origin before starting the site.

### GitHub CI and game images

The V2 workflow tests the app against MySQL and checks the Worker bundle. Pushes to `master` publish two independent outputs after tests pass. Pull requests never publish.

- GHCR application image (`linux/amd64`, `linux/arm64`), tagged `v2` and `sha-<full commit>`. The package owner must grant pull access or make the package public after the first publish.
- GitHub prerelease `v2-images-<digest>` containing `img.tar.gz` and `img.tar.gz.sha256`. Unchanged catalogs and mirror script reuse the existing pack. The app image label `io.weapon-paints.images-tag` identifies its matching release. Wait for both jobs to succeed before a first install.

**Small servers:** set `WP_IMAGE=ghcr.io/jasonlee155/cs2-weapon-paint-website:v2` and `WP_IMAGE_DIR=./img` in `.env` (adjust the repository for forks). Select the Compose ingress below, then run in the directory containing `.env`. The archive is temporary; only the extracted `img/` remains.

```sh
set -eu
docker compose pull weapon-paints
image=$(docker compose config --images | grep '^ghcr.io/.*/cs2-weapon-paint-website:')
pack=$(docker image inspect "$image" --format '{{index .Config.Labels "io.weapon-paints.images-tag"}}')
case "$pack" in v2-images-*) ;; *) echo 'Missing image pack label' >&2; exit 1;; esac
if [ "$(cat img/.pack 2>/dev/null || true)" != "$pack" ]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  url="https://github.com/Jasonlee155/cs2-weapon-paint-website/releases/download/$pack"
  curl -fsSL "$url/img.tar.gz" -o "$tmp/img.tar.gz"
  curl -fsSL "$url/img.tar.gz.sha256" -o "$tmp/img.tar.gz.sha256"
  (cd "$tmp" && sha256sum -c img.tar.gz.sha256)
  tar -xzf "$tmp/img.tar.gz"
  echo "$pack" > img/.pack
fi
docker compose up -d --no-build --wait
```

**External assets (R2, OSS, COS, etc.):** instead of extracting locally, upload the same `img/` tree to your HTTPS origin and set `ASSET_BASE_URL=https://assets.example.com` without a trailing `/img`. Requests for `/img/skins/...` redirect to that origin. Uploading to object storage is optional and not automated. The app and CI do not require storage credentials.

**Building from source:** for local images run `pnpm images:mirror && pnpm images:check` before deploying. Leave `WP_IMAGE_DIR` unset to mount `./frontend/public/img` read-only. Alternatively extract the release in the project root and use `WP_IMAGE_DIR=./img`. Do not use the old `WP_SKIP_IMAGE_MIRROR` flag.

### Direct HTTPS (default)

Leave `COMPOSE_FILE` unset and set `SITE_DOMAIN` to the public hostname. Caddy manages HTTPS on ports 80/443.

```sh
docker compose build
# Fresh database only: docker compose run --rm weapon-paints node scripts/init-db.mjs
docker compose up -d --no-build
```

For prebuilt deployments follow the small-server instructions above instead of building locally.

### Existing Cloudflare Tunnel (Debian 13)

The two tunnel files are **standalone alternatives**, not overrides. Neither starts Caddy or a second `cloudflared`. No tunnel token is needed in the website's `.env`. Set `DOMAIN_NAME=https://skins.example.com` using your real public hostname, not the HTTP origin. Keep your `SESSION_SECRET`, game key and database credentials. For a new secret use `openssl rand -hex 32`. If MySQL is on the Docker host use `DB_HOST=host.docker.internal` and allow the container network to reach MySQL; `127.0.0.1` inside the app means the app container itself.

Choose one mode in `.env`, **replacing** any old `COMPOSE_FILE=docker-compose.yml:compose.tunnel.yml` line. Do not overwrite custom database network settings: if needed, retain those settings in a separate Compose override.

| Existing connector | Set in `.env` | Tunnel HTTP service |
| --- | --- | --- |
| Host systemd service or host-network container | `COMPOSE_FILE=compose.cloudflared.yml` | `http://127.0.0.1:18080` |
| Container on a user-defined Docker network | `COMPOSE_FILE=compose.cloudflared-docker.yml` and `CLOUDFLARED_NETWORK=cloudflared_default` on separate lines | `http://weapon-paints:8080` |

Host mode publishes only to IPv4 loopback. To change the port, set `WP_TUNNEL_PORT` and update the tunnel origin accordingly. Container mode publishes no host ports. Replace `cloudflared_default` with the actual network shared with your connector (`docker inspect cloudflared --format '{{json .NetworkSettings.Networks}}'`, using its container name).

```sh
docker compose config --services  # only weapon-paints
docker compose build weapon-paints
# Fresh database only: docker compose run --rm weapon-paints node scripts/init-db.mjs
docker compose up -d --no-build --wait
docker compose ps
```

If migrating from a running Caddy deployment, stop and remove **only this project's** Caddy service before switching files: `docker compose -f docker-compose.yml rm -sf caddy`. This interrupts direct HTTPS, so coordinate the cutover. Changing `COMPOSE_FILE` alone does not stop an old container.

In the [existing tunnel](https://developers.cloudflare.com/tunnel/concepts/routing/), map the public hostname (all paths) to the HTTP service above. Do not cache `/api/*` or `/img/*`. Check `curl -fsS https://skins.example.com/api/ready` for `{"status":"OK"}`. For source builds, keep `.env` in place and run `git pull --ff-only origin master && docker compose up -d --build --wait`. Prebuilt deployments continue using the `:v2` image tag.

## Cloudflare Workers

Build with `pnpm build:web`. Use a [MySQL Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-mysql/) configuration **with query caching disabled** for immediate read-after-write behavior. Add the actual binding ID and origin to `wrangler.jsonc` before deploying:

```jsonc
"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "your-hyperdrive-id" }],
"vars": { "DOMAIN_NAME": "https://skins.example.com", "ASSET_BASE_URL": "https://assets.example.com" }
```

Set `SESSION_SECRET`, `GAME_SERVER_API_KEY` and `STEAM_API_KEY` via `pnpm exec wrangler secret put NAME`. For `pnpm dev:worker`, put secrets in `.dev.vars` instead, set `DOMAIN_NAME` to the local Worker origin, and supply `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` for local MySQL. Use `pnpm deploy:worker` to publish. Optionally bind a Workers rate limiter named `LIMITER`; without it, rate limits are per isolate. Standard Workers hosting is not a guarantee of mainland China connectivity.

## Checks

`pnpm typecheck`, `pnpm build`, `pnpm exec wrangler deploy --dry-run`. `pnpm test:integration` requires a compiled API and a **local test MySQL** user with create/drop database privileges (`TEST_MYSQL_PORT`, `TEST_MYSQL_USER`, `TEST_MYSQL_PASSWORD`). It creates and removes a randomly named isolated database, never the configured site database.

## API contract for plugin and clients

All application endpoints use JSON. Send `Content-Type: application/json` for writes and `credentials: include`; successful responses preserve the object shapes described below. Every protected route requires the signed HttpOnly `wp_session` cookie.

### Authentication

| Method | Path | Body / result |
| --- | --- | --- |
| `GET` | `/api/v1/auth/steam` | Redirect to Steam OpenID |
| `GET` | `/api/v1/auth/steam/callback` | Steam callback; redirects to `/` |
| `GET` | `/api/v1/profile` | Current public profile |
| `POST` | `/api/v1/auth/logout` | `{ "success": true }` |

### Game-server QR login

These are the only endpoints the next plugin migration needs. The game server sends its existing bearer API key; no browser cookie is used for issuance.

| Method | Path | Body / result |
| --- | --- | --- |
| `POST` | `/api/v1/auth/qr/issue` | `{ "steam_id": "7656119..." }`; returns `session_id`, `qr_url`, `login_url`, `expires_in` |
| `GET` | `/api/v1/auth/qr/:session.png` | Private PNG; use `qr_url` exactly |
| `GET` | `/api/v1/auth/qr/login?token=...` | Consumes the token once and redirects to `/` |

Issue example:

```sh
curl -X POST https://skins.example.com/api/v1/auth/qr/issue \
  -H "Authorization: Bearer $GAME_SERVER_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"steam_id":"76561198000000001"}'
```

The plugin should display or return `qr_url`, and the QR contents should be `login_url`. Tokens expire after `QR_LOGIN_TTL` seconds and are atomically single-use. A second consume returns `401`. Do not cache any QR endpoint.

### Loadouts

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/loadout` or `/api/v1/loadout?team=T|CT` | Both teams or one team bootstrap |
| `GET` | `/api/v1/loadout/:team/weapons` | Team bootstrap alias |
| `PUT` | `/api/v1/loadout/:team/weapons/:defindex` | Save paint, wear, seed, name tag, StatTrak, stickers and keychain |
| `DELETE` | `/api/v1/loadout/:team/weapons/:defindex` | Reset one weapon |
| `GET/PUT` | `/api/v1/loadout/:team/knife` | Read or save knife |
| `GET/PUT` | `/api/v1/loadout/:team/agent` | Read or save team agent |
| `GET/PUT` | `/api/v1/loadout/:team/gloves` | Read or save gloves |
| `PUT` | `/api/v1/loadout/:team/music` | Save music kit; body may include `both_teams` |
| `PUT` | `/api/v1/loadout/:team/pin` | Save pin; body may include `both_teams` |
| `DELETE` | `/api/v1/loadout/:team` | Reset one team |
| `DELETE` | `/api/v1/loadout` | Reset both teams |

`:team` is `t` or `ct` (uppercase is also accepted). SteamID values stay strings. Do not send numeric JavaScript SteamID values.

### Saved presets

`GET /api/v1/presets`, `GET /api/v1/presets/public`, and `GET /api/v1/presets/candidates?scope=team&team=T` read presets. Use `POST /api/v1/presets` to create, `PUT /api/v1/presets/:id` to update, `DELETE /api/v1/presets/:id` to delete, and `POST /api/v1/presets/:id/apply`, `/public`, or `/copy` for the corresponding action. Request and response fields remain the existing `name`, `scope`, `team`, `is_public`, thumbnail fields, and `loadouts`/`success` objects.

There are no legacy PHP API aliases. The plugin must migrate to the QR contract above; do not add compatibility routes back.

## Data and images

Weapon definitions, stickers, keychains, and many skin images come from [Nereziel/cs2-WeaponPaints](https://github.com/Nereziel/cs2-WeaponPaints). Rights belong to Valve, Nereziel, and other respective owners.

Helper scripts (from repo root):

- `pnpm plugin:update` - fetch/sync plugin data
- `pnpm images:mirror` - restore missing images under `frontend/public/img/` and convert to WebP; repeat after `plugin:update`. Use `--force` to refresh changed images sharing the same ID.
- `pnpm images:check` - require referenced catalog images to exist locally.
- `pnpm catalog:labels` - refresh Simplified Chinese names and rarity colors from the pinned [CSGO-API](https://github.com/ByMykel/CSGO-API) snapshot after catalog changes. Commit `frontend/catalog-zh.json` and `frontend/src/lib/itemLabels.json` with the update. To use a local snapshot, set `CSGO_API_ZH_DIR` to its `public/api/zh-CN` directory. Normal builds and players do not need upstream access for names or grades.
- `pnpm textures:manifest` - update the 3D availability manifest.

Mirrored images are git-ignored. Commit the normalized `/img/...` catalog paths after updating plugin data. Production JSON omits `image_remote`; keep the source catalogs for rebuilding. Steam authentication and user avatars still use external services.

## Legal

- Educational / hobby use only
- Not affiliated with Valve or Steam
- Do not use to bypass in-game purchases or monetization
- Run only on servers you control
