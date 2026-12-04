# Cards 📇

**English** · [Русский](README.ru.md)

A spaced-repetition flashcard app built with Django. Create cards, review them on a schedule that adapts to how well you know each one, organize them into shareable collections, turn files into cards with AI, and study offline on your phone.

> **Status: work in progress.** The features below are functional and tested. The site runs on its own server (`deploy/`); the phone app runs through Expo Go for now.

## Features

- **Spaced repetition** — each card climbs a ladder of review intervals (90 seconds → 1 month) after 2–3 correct answers per stage. A wrong answer takes nothing away; the card just comes back 5–6 cards later in the same session.
- **Flip-card review** — click the card (or answer it) to reveal the back, in a real 3D flip.
- **Collections** — group your cards into named collections with three visibility levels: private, unlisted (share by link), or public (listed in the shared library).
- **Shared library** — browse other users' public collections and copy ("take") individual cards into your own, starting fresh at stage 0.
- **Topic runs** — go through a whole collection in rounds: each next round only has the cards you missed. Separate from the review schedule; progress is saved.
- **LaTeX formulas** in cards: `\( R = \frac{U}{I} \)` inline, `$$ P = I^2 R $$` on its own line (a single `$` is plain text).
- **AI import from files** — PDF, FB2, TXT, HTML or textbook screenshots: an AI (Claude or OpenAI) proposes cards, each linked to its place in the source; you review them and add them to a collection and the review pool. Use your own API key (profile) or the server's key with a daily limit. Details (in Russian): `description/ai-import.md`.
- **Picture cards** — an image or diagram with its labels covered, to recall them.
- **Nickname or email login** — register with a nickname (shown as the author of shared collections) and sign in with either it or your email.
- **Themes** — light, dark and "paper", remembered across visits.
- **Test mode** — a toggle that compresses review intervals to seconds, for trying out the whole scheduling flow without waiting.

## Screenshots

| | |
|---|---|
| ![Card list, light theme](docs/screenshots/cards-light.png) | ![Card list, dark theme](docs/screenshots/cards-dark.png) |
| ![Review — question side](docs/screenshots/review-question.png) | ![Review — answer side, after flipping](docs/screenshots/review-answer.png) |
| ![Public library](docs/screenshots/library.png) | |

## Tech stack

- **Server:** Django 6.1, Django REST Framework, SQLite, server-rendered templates with vanilla CSS/JS. AI import: pypdfium2, Anthropic and OpenAI SDKs.
- **Production:** Docker, gunicorn, Caddy (automatic HTTPS) — see `deploy/`.
- **Mobile (`mobile/`):** Expo + React Native, TypeScript, local SQLite, offline-first sync with the server.

Product spec and design notes (in Russian) live in [`description/`](description/).

## Getting started

```bash
git clone https://github.com/paladinchik56/memoryCards.git
cd memoryCards
python -m venv .venv
source .venv/bin/activate        # .venv\Scripts\activate on Windows
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

Open `http://127.0.0.1:8000/`, register an account (confirmation codes are sent via Django's console email backend by default — check your terminal output for the code), and start adding cards.

For AI import, add your own key in the profile ("AI for import") or a server key in `.env` (`AI_SERVER_PROVIDER`, `AI_SERVER_KEY`).

In production set `DJANGO_DEBUG=0`, `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS` and friends — `deploy/` has a ready Docker + Caddy setup (notes in `description/deploy.md`).

### With Docker

Only Docker and Docker Compose are needed — no local Python or Node.

```bash
docker compose up                    # website + API on http://localhost:8000
docker compose --profile mobile up   # + Expo dev server for the phone (QR code in the logs)
```

The project folder (code and `db.sqlite3`) is mounted, so edits apply immediately.
Overrides: `WEB_PORT`, `EXPO_PORT`, `LAN_IP` (your computer's LAN address for the phone).
Run management commands with `docker compose exec web python manage.py <command>`.

Run the test suite with:

```bash
python manage.py test
```

## Mobile app

In [`mobile/`](mobile/). It connects to the production server by default, so no local Django is needed: run `docker compose --profile mobile up mobile` and scan the QR code with Expo Go — see [`mobile/README.md`](mobile/README.md). Troubleshooting and `.apk` builds (in Russian): [`description/run-on-android.md`](description/run-on-android.md).

## Mobile API

JSON API for the (upcoming) offline-first mobile app, under `/api/`. Every call except login sends `Authorization: Token <token>`.

| Method | Path | What |
|---|---|---|
| POST | `/api/auth/token/` | `{login, password}` (nickname or email) → `{token, user}` |
| POST | `/api/auth/logout/` | revoke the token |
| GET | `/api/me/` | current user |
| GET | `/api/scheduler/` | the review interval ladder |
| GET | `/api/library/` | public collections of other users |
| GET | `/api/shared/<share_token>/` | one collection with its cards |
| POST | `/api/shared/<share_token>/take/` | copy it: `{target: "new" \| null \| "<collection uuid>", cards?: [uuid]}` |
| POST | `/api/sync/` | push local changes + pull server changes since `since` |
| … | `/api/import/…`, `/api/ai-settings/` | AI import from files — listed at the top of `importer/api.py` |

Sync model (full contract in the `sync` docstring in `api/views.py`):
- Every card, collection and review has a client-generated UUID, so the app can create them offline.
- Progress is synced as **review events** (`card, correct, reviewed_at`), never as a stage number: the server replays them with the same scheduler as the website, idempotently by event UUID.
- Card text and collections: the later edit wins (`content_updated_at` / `updated_at`); reviews don't count as edits.
- Deletions travel as tombstones in `deleted`.
- `cards/scheduler_vectors.json` is the shared contract for the interval ladder; the app's tests must check against it.

## Roadmap

- [x] Mobile app for Android (via Expo Go)
- [x] AI import from files
- [x] Own server with HTTPS
- [ ] Standalone `.apk`, then iOS
- [ ] Nightly backups and email for confirmation codes on the server
- [ ] Redesign the website
- [ ] Interface translations (ru and en now; later de, es)
- [ ] First tagged release
