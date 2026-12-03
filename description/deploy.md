# Сервер (Contabo VPS)

Сайт и API для приложения: **https://77-216-189-138.sslip.io**

`sslip.io` — бесплатное имя, которое указывает на IP из своего названия (77.216.189.138). Сертификат HTTPS выдаёт Let's Encrypt; Caddy получает и продлевает его сам.

## Что где лежит на сервере

| Путь | Что это |
|---|---|
| `/srv/cards/app/` | код (копия проекта без личных данных) |
| `/srv/cards/data/db.sqlite3` | база |
| `/srv/cards/data/media/` | картинки карточек и страницы импорта |
| `/srv/cards/.env` | секреты: `DJANGO_SECRET_KEY`, адрес сайта, ключ ИИ сервера. Только на сервере, права 600 |
| `/srv/cards/compose.env` | `SITE_ADDRESS` для Caddy |
| `/srv/cards/backups/` | ночные копии базы и картинок (если включены) |

Контейнеры (`deploy/docker-compose.yml`):
- `web` — Django под gunicorn, наружу не открыт;
- `caddy` — HTTPS. Отдаёт `/static/` и только две папки картинок (`/media/card_images/`, `/media/import_pages/`), всё остальное передаёт в Django.

Файрвол (ufw): открыты только 22, 80 и 443.

## Обновить сервер после изменений в коде

С этого компьютера, из папки проекта:

```
rsync -az --delete --exclude-from=deploy/rsync-exclude ./ root@77.216.189.138:/srv/cards/app/
ssh root@77.216.189.138 'cd /srv/cards/app/deploy && docker compose --env-file /srv/cards/compose.env up -d --build'
```

`deploy/rsync-exclude` не пускает на сервер личное: «my content», `description/`, `.env`, `.mcp.json`, локальную базу и картинки, `.git`, `mobile/`. Миграции выполняются сами при запуске контейнера.

## Полезное

- Логи: `ssh root@77.216.189.138 'cd /srv/cards/app/deploy && docker compose --env-file /srv/cards/compose.env logs --tail 100 web'`
- Ключ ИИ сервера: дописать `AI_SERVER_KEY=...` в `/srv/cards/.env`, затем выполнить `up -d` (как при обновлении).
- Почта не настроена: код подтверждения при регистрации пишется в лог `web`. Чтобы письма уходили, нужен SMTP — добавить настройки почты в `.env`.
