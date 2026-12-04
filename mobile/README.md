# Cards — mobile app

Expo (SDK 58) + React Native + TypeScript. Offline-first: the blitz lives in a
local SQLite database and syncs with the Django API (`/api/`) when online.

## Run on a phone (development)

The app talks to the production server (`extra.defaultServer` in `app.json`,
https://77-216-189-138.sslip.io), so only Expo has to run on this computer.
From the repo root, with Docker (QR code in the logs):
```bash
LAN_IP=<your-LAN-IP> docker compose --profile mobile up mobile
```
Without Docker: `npm install && npx expo start`.

Wait for the QR code, then scan it with **Expo Go** (same Wi-Fi). The first
load after starting Expo takes up to a minute (bundling + ~7 MB download).

To test against a local Django instead, run `docker compose --profile mobile up`
(adds `web` on :8000) and type `http://<your-LAN-IP>:8000` on the login screen.

The app syncs on start, when it comes back to the foreground, every minute
while open, when the network returns and after local changes.

## Checks

```bash
npm test           # scheduler + blitz order vs ../cards/scheduler_vectors.json
npm run typecheck
```

## Layout

- `src/app/` — screens (Expo Router). `(tabs)/` = Study, Library, Profile.
- `src/lib/scheduler.ts`, `blitz.ts` — ports of `cards/scheduler.py`, `cards/blitz.py`; keep in step.
- `src/lib/db.ts` — local schema and queries; `sync.ts` — push outbox / pull changes.
- `src/app/import/`, `ai-settings.tsx` — AI import (online only; server API in `importer/api.py`).
- `src/lib/i18n.ts` — all UI strings (ru, en).
