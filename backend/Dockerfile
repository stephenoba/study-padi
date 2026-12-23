FROM python:3.13-slim

COPY --from=ghcr.io/astral-sh/uv:0.9.8 /uv /bin/uv

# The environment lives outside /app so that mounting the source doesn't hide it.
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    PATH=/opt/venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /app

COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev

COPY . .
RUN DEBUG=true python manage.py collectstatic --noinput

RUN useradd --uid 1000 --create-home app && mkdir -p /data/media && chown -R app /data
USER app

EXPOSE 8000

# Production start. docker-compose.yml replaces it with the auto-reloading server.
# Run `python manage.py migrate` as a separate release step.
CMD ["gunicorn", "config.wsgi", "--bind", "0.0.0.0:8000", "--workers", "3"]
