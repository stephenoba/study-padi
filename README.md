# study_padi

An AI study companion. Create a course, upload your notes, and get a page to learn from, flash cards and test questions.

So far you can create an account, add your courses, upload notes, search them by meaning, and choose which AI model will write your lessons. Learning pages, flash cards and test questions come next.

## Run it

You need [Docker](https://docs.docker.com/get-docker/) and nothing else.

```bash
git clone https://github.com/stephenoba/study-padi.git
cd study-padi
docker compose up --build
```

Then open http://localhost:5173 and create an account.

The first start downloads about 4 GB, most of it [Ollama](https://ollama.com), which runs the AI model that makes notes searchable. The app is usable before the model itself (about 270 MB) has arrived. Notes uploaded early wait for it for up to 20 minutes or so.

**Already have Ollama?** Use yours and skip that download. Settings in a `.env` file next to `docker-compose.yml` are remembered:

```bash
ollama pull nomic-embed-text
echo "OLLAMA_URL=http://host.docker.internal:11434" >> .env
docker compose up --build web worker
```

Always name `web worker` when starting, because a plain `docker compose up` also starts the Ollama in Docker.

On Linux, Ollama must also listen beyond localhost, so start it with `OLLAMA_HOST=0.0.0.0`. That opens it to your network too, unless a firewall blocks port 11434.

Also running:

- http://localhost:8000/api/docs to browse and try the API. Reload the page after signing up or signing in there, because that replaces its security token
- http://localhost:8000/admin/ for the admin site

To create an admin account, run this in another terminal:

```bash
docker compose exec api python manage.py createsuperuser
```

Emails, such as password reset links, are printed in the `docker compose up` output.

Code changes in `backend/` and `frontend/src/` reload on their own, except in the worker: run `docker compose restart worker` after changing how notes are processed. Run `docker compose up --build` again after changing dependencies or other frontend files. Database migrations run when the API starts, so run `docker compose restart api` after adding one.

**Port already in use?** Choose others: `WEB_PORT=5174 API_PORT=8001 DB_PORT=5433 OLLAMA_PORT=11436 docker compose up`

**Stop it** with `docker compose down`. Your data is kept. `docker compose down --volumes` deletes it, along with uploaded files and the downloaded model.

## The dashboard

After signing in, the dashboard shows each course and how many of its files are ready, still being read, or failed. The numbers update by themselves while files are read. The menu lists every course from any page. On small screens it opens from the button at the top left.

## Notes and search

Open a course and add PDF, DOCX or PPTX files, up to 50 MB each. The `worker` service reads each one, splits it into passages and stores their embeddings in Postgres. Search then finds the passages closest in meaning to a question.

- Older DOC and PPT files, scans and photos can't be read yet.
- The embedding model works best in English.
- Your notes stay on your computer.

Without a graphics card, a long file can take minutes: about 0.4 seconds for each passage of 1,200 characters on an Apple M3. Files take turns, so a long one doesn't hold up the rest. On a Mac, your own Ollama is many times faster than the one in Docker, which can't use the graphics chip.

**Another embedding model:** set `EMBEDDING_MODEL=its-name` in that same `.env` file and start the app the way you usually do. The `ollama` service downloads the model, which has arrived once `docker compose ps` says it's healthy. With your own Ollama, pull it yourself. Then embed the notes again:

```bash
docker compose exec api python manage.py reembed
```

Notes can't be searched until they've been embedded again. If some fail, such as when the model wasn't there yet, run `reembed` again.

## Settings page

**Settings** in the menu is where each student chooses what will write their lessons: a local model, which runs in Ollama, or GPT with their own OpenAI API key. Lessons themselves come next, so for now the choice is only saved, and no lesson model is downloaded.

| | Model | Needs | About |
|---|---|---|---|
| Local | `gemma4:e4b` (default) | About 16 GB of memory, 6.6 GB of disk | Free and private. Slow without a graphics chip |
| Local | `gemma4:e2b` | About 8 GB of memory, 4.6 GB of disk | Lighter and faster, but the least capable |
| GPT | `gpt-6-luna` (default for GPT) | OpenAI credit, from $5 | About 1 US cent a lesson. Guesses more often |
| GPT | `gpt-6.1-terra` | OpenAI credit, from $5 | About 8 US cents a lesson. More careful |

The "i" next to each model says more. Costs are estimates until lessons exist, and memory figures are suggestions. To offer another model, add it to `backend/ai/models.py`, with a migration, and to `frontend/src/api.ts` and `frontend/src/models.ts`.

- A key is checked with OpenAI before it's saved, by asking for the list of models. That needs an internet connection and is free.
- Keys are stored encrypted, and the app never shows them again. Remove one there at any time.
- GPT will send parts of your notes to OpenAI. A local model won't.

For local use there is nothing to set up. Anywhere else, set `ENCRYPTION_KEYS`, as described in `backend/.env.example`, and keep a copy somewhere safe: without it, saved API keys can't be read. The key used locally is public, so never use it for real students.

**Replace an encryption key** by putting the new one in front, `ENCRYPTION_KEYS=new,old`, and restarting the API and the worker. Then run `python manage.py reencrypt` where the API runs, with the same settings, and remove the old key once it says so. The compose file always uses the local key, so there is nothing to replace there.

## Models on a USB stick

Short on disk space? Ollama can keep its models on a USB stick and run them from there. The model still loads into memory, so a stick saves disk space, not memory. Use a USB 3 stick or an external SSD, because a slow one makes the first answer after each load slow too.

**Format the stick first**, as exFAT, or as APFS if only Macs will use it. FAT32 can't hold files over 4 GB. Formatting erases the stick.

Run Ollama directly on your computer, not in Docker. That also saves the 4 GB Ollama image, and on a Mac it's much faster.

1. [Install Ollama](https://ollama.com/download), and quit it if it started by itself. On Linux, that takes `sudo systemctl stop ollama`.
2. Start it with a folder on the stick, and leave that terminal open.

On a Mac, for a stick called `STICK`:

```bash
OLLAMA_MODELS=/Volumes/STICK/ollama/models ollama serve
```

On Windows, in PowerShell, for a stick that is drive `E:`:

```powershell
$env:OLLAMA_MODELS = "E:\ollama\models"
ollama serve
```

On Linux, use the Mac command with the folder where the stick is mounted, and add `OLLAMA_HOST=0.0.0.0` in front, as described under "Already have Ollama?".

3. In another terminal, download the models to it. The first makes notes searchable, and the second is for lessons, once they're ready:

```bash
ollama pull nomic-embed-text
ollama pull gemma4:e4b
```

4. Connect the app to it, as described under "Already have Ollama?".

- **Start Ollama this way each time.** Opened normally, it looks in its usual folder, and the models seem to be gone.
- **Quit Ollama before unplugging the stick.** While it's out, notes can't be read or searched, and lessons won't work.

**Used the Ollama in Docker before?** Once the app works with the stick, free the space it took. This deletes only the downloaded models and Ollama itself, not your notes. The volume's name starts with your folder's name, so check it with `docker volume ls` first:

```bash
docker compose rm --stop --force ollama
docker volume rm study-padi_ollama-models
docker image rm ollama/ollama:0.40.21
```

**With Ollama in Docker,** set the folder in the `.env` file next to `docker-compose.yml`, remove any `OLLAMA_URL` line there, then run `docker compose up`:

```bash
echo "OLLAMA_MODELS_DIR=/Volumes/STICK/ollama" >> .env
```

On a Mac this needs an APFS stick: Ollama in Docker stops with "operation not permitted" on exFAT. If the stick is missing, the `ollama` service refuses to start. Quit Docker before ejecting the stick, because it keeps files on it open.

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

To process notes outside Docker, run `uv run python manage.py procrastinate worker --delete-jobs successful` next to the server. It needs an embedding model: start one with `docker compose up -d ollama`, or set `OLLAMA_URL` in `backend/.env` to your own. If you changed `OLLAMA_PORT` or `EMBEDDING_MODEL`, set `OLLAMA_URL` or `EMBEDDING_MODEL` there to match.

**Measure search quality** after changing how notes are read, split, embedded or searched. This uses the real model too:

```bash
uv run pytest evals -s
```

## Work on the frontend

You also need [Node.js](https://nodejs.org) 26, or 24 from 24.15 on, and [pnpm](https://pnpm.io/installation).

```bash
docker compose up -d --build worker ollama
cd frontend
pnpm install
pnpm dev
pnpm vitest run
pnpm lint
pnpm build
```

`pnpm dev` uses port 5173, so stop the `web` container first if it's running: `docker compose stop web`. If you changed the ports, set the same `API_PORT` and `WEB_PORT` here.

## Run the end-to-end tests

They use real browsers against the app started with `docker compose up`.

```bash
cd e2e
pnpm install
pnpm exec playwright install chromium webkit firefox
pnpm exec playwright test
```

If you changed the web port, set the same `WEB_PORT` here. The tests create accounts in your local database and clear its rate limits.

## Settings

`backend/.env.example` lists every setting, including what production needs. The compose file is for local use only: it runs in debug mode with a known password.

Project rules and conventions are in [CLAUDE.md](CLAUDE.md).
