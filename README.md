# study_padi

An AI study companion. Create a course, upload your notes, and get a page to learn from, flash cards and test questions.

So far this repo has the API with accounts and sign-in. The web app and the study features come next.

## Run it

You need [Docker](https://docs.docker.com/get-docker/) and nothing else.

```bash
git clone https://github.com/stephenoba/study-padi.git
cd study-padi
docker compose up --build
```

Then open:

- http://localhost:8000/api/docs to browse and try the API. Reload the page after signing up or signing in there, because that replaces its security token
- http://localhost:8000/admin/ for the admin site

To create an admin account, run this in another terminal:

```bash
docker compose exec api python manage.py createsuperuser
```

Emails, such as password reset links, are printed in the `docker compose up` output. The page the reset link opens is part of the web app, which isn't built yet.

Code changes in `backend/` reload on their own. Run `docker compose up --build` again after changing dependencies.

**Port already in use?** Choose others: `API_PORT=8001 DB_PORT=5433 docker compose up`

**Stop it** with `docker compose down`. Your data is kept. `docker compose down --volumes` deletes it.

## Work on the backend

You also need [uv](https://docs.astral.sh/uv/).

```bash
docker compose up -d db
cd backend
cp -n .env.example .env
uv sync
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run mypy .
```

`backend/.env.example` lists every setting, including what production needs. The compose file is for local use only: it runs in debug mode with a known password.

Project rules and conventions are in [CLAUDE.md](CLAUDE.md).
