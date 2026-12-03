# Production image: gunicorn behind Caddy (deploy/docker-compose.yml). Code is baked in.
FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
# Static files for Caddy; any value works for the key here, the real one comes at runtime.
RUN DJANGO_SECRET_KEY=build-only DJANGO_STATIC_ROOT=/app/staticfiles python manage.py collectstatic --noinput -v0
RUN useradd --uid 1000 --create-home cards
USER cards

EXPOSE 8000
# Threads: AI imports run in background threads of the worker; rewrites wait up to ~2 min for the AI.
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn djangoproject.wsgi --bind 0.0.0.0:8000 --workers 2 --threads 8 --timeout 180 --access-logfile -"]
