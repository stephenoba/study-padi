# study_padi

An AI study companion. Create a course, upload your notes, and get a page to learn from, flash cards and test questions.

So far you can create an account and add your courses. Uploading notes and learning from them come next.

## Run it

You need [Docker](https://docs.docker.com/get-docker/) and nothing else.

```bash
git clone https://github.com/stephenoba/study-padi.git
cd study-padi
docker compose up --build
```

Then open http://localhost:5173 and create an account.

Also running:

- http://localhost:8000/api/docs to browse and try the API. Reload the page after signing up or signing in there, because that replaces its security token
- http://localhost:8000/admin/ for the admin site

To create an admin account, run this in another terminal:

```bash
docker compose exec api python manage.py createsuperuser
```

Emails, such as password reset links, are printed in the `docker compose up` output.

Code changes in `backend/` and `frontend/src/` reload on their own. Run `docker compose up --build` again after changing dependencies or other frontend files. Database migrations run when the API starts, so run `docker compose restart api` after adding one.

**Port already in use?** Choose others: `WEB_PORT=5174 API_PORT=8001 DB_PORT=5433 docker compose up`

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

## Work on the frontend

You also need [Node.js](https://nodejs.org) 26, or 24 from 24.15 on, and [pnpm](https://pnpm.io/installation).

```bash
docker compose up -d --build api
cd frontend
pnpm install
pnpm dev
pnpm vitest run
pnpm lint
pnpm build
```

`pnpm dev` uses port 5173, so stop the `web` container first if it's running: `docker compose stop web`. If you changed the ports, set the same `API_PORT` and `WEB_PORT` here.

## Run the end-to-end tests

They use a real browser against the app started with `docker compose up`.

```bash
cd e2e
pnpm install
pnpm exec playwright install chromium
pnpm exec playwright test
```

If you changed the web port, set the same `WEB_PORT` here. The tests create accounts in your local database and clear its rate limits.

## Settings

`backend/.env.example` lists every setting, including what production needs. The compose file is for local use only: it runs in debug mode with a known password.

Project rules and conventions are in [CLAUDE.md](CLAUDE.md).
