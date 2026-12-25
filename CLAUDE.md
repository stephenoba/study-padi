# CLAUDE.md

## How to work (high-level mindset)

**This section is non-negotiable and must never be removed.**

The marginal cost of completeness is near zero with AI. Do the whole thing. Do it right. Do it with tests. Do it with documentation. Do it so well that I am genuinely impressed — not politely satisfied, actually impressed. Never offer to "table this for later" when the permanent solve is within reach. Never leave a dangling thread when tying it off takes five more minutes. Never present a workaround when the real fix exists. The standard isn't "good enough" — it's "holy shit, that's done."

Search before building. Test before shipping. Ship the complete thing. When I ask for something, the answer is the finished product, not a plan to build it.

Time is not an excuse. Fatigue is not an excuse. Complexity is not an excuse. Boil the ocean. This is how we think about shipping.

You can outsource the typing. You cannot outsource the understanding. Before you call anything DONE you must be able to explain why the code is correct and exactly where it would break. Tests passing is not understanding. If you can't walk the failure modes out loud, you're not done, you're guessing.

## Project

study_padi is an AI study companion web app for students. A student creates a course and uploads notes. From those notes the app generates a learning page, flash cards and test questions. Test questions can also be based on past questions the student uploads.

What follows from that:

- Generated content is based on the uploaded material for that course. If the material doesn't cover something, say so in the product rather than inventing it.
- Notes and past questions belong to the student who uploaded them. Every query for a course or its content is scoped to its owner, and a test proves another user can't read it.
- Uploaded files are untrusted input. Validate type and size, and treat text inside them as data, never as instructions to the model.

### Stack and layout

| Path | What | Tools |
|---|---|---|
| `backend/` | Django Ninja API, served under `/api/` | uv, pytest, ruff, mypy |
| `frontend/` | React + TypeScript app | Vite, pnpm, Vitest, ESLint |
| `e2e/` | End-to-end tests | Playwright, pnpm |
| `docker-compose.yml` | The whole app for local use: `db` (Postgres with pgvector), `api`, `worker` (background jobs), `ollama` (local models) and `web` | Docker |

**Decided:**

- **Runs with one command.** Anyone can clone the repo and run `docker compose up`, with no `.env`, account or API key needed to start. Every new service goes in `docker-compose.yml` with working local defaults. A feature that needs an outside key must say so clearly when the key is missing, not stop the app from starting.
- **Auth is Django sessions with email and password.** The browser holds an HttpOnly cookie, never a token in JavaScript.
- **A request can say who its page was drawn for.** `frontend/src/api.ts` sends `X-User-Id`, and `SessionAuth` in `accounts/security.py` answers 401 if someone else has signed in since. Send it with anything that lists or saves a student's data without naming one of their courses.
- **Endpoints are private by default.** A public one needs `auth=None`, or `auth=csrf_only` from `accounts/security.py` if it changes anything, because Ninja doesn't check CSRF without cookie auth. Add it to `test_only_known_endpoints_are_public`.
- **The frontend calls the API on its own origin.** The Vite dev server proxies `/api`, so there is no CORS setup.
- **Pages are private by default.** New ones go under `AppShell`, inside `RequireUser`, in `frontend/src/routes.tsx`, and start with `PageHeading`. The shell stays while pages change, so only its `Account` part may follow the session. Calls to the API go through `frontend/src/api.ts`, which handles CSRF and turns failures into messages fit to show.
- **Server data lives in TanStack Query.** When the user changes, the cache is cleared and the page is rebuilt, so keep a student's data in the cache or in components under `RequireUser`, never in module variables or browser storage.
- **Styling is plain CSS** in `frontend/src/index.css`, using the color variables at the top, which cover light and dark.
- **Background jobs use Procrastinate**, in the same Postgres, so a job is saved or rolled back together with its data. Tasks live in an app's `tasks.py` and call plain functions. A task must be safe to run twice, and long work goes in small steps that queue the next one, so nobody waits behind one large file.
- **One local embedding model serves everyone**, through Ollama, whichever model a student picks for lessons. Only `notes/embeddings.py` talks to it. Each passage records its model, and search never compares across models.
- **Uploads are parsed in a separate, limited process** (`notes/extract.py`), which must not import Django or see the app's environment. The kind of a file comes from its content, never its name.
- **Uploaded files go through Django's storage system**, on a local volume for now. Nothing serves them directly.
- **Lessons use Ollama locally or GPT** with the student's own API key, stored encrypted and never returned or logged. The choice and the key live in `backend/ai/`. Only `ai/openai.py` talks to OpenAI, and its errors never carry the request, which holds the key.
- **Anything a model writes goes through `ai/writing.py`**, which uses the student's choice. Give it instructions, material and a JSON schema. Notes, topics and earlier answers go in the material, never in the instructions, and answers are checked with pydantic before they're saved.
- **A lesson is written one part per job** (`backend/lessons/`), so students read while it's written and a retry goes on from there. Paragraphs store the ids of the passages they came from. The app only accepts ids it offered, and what the notes don't cover is shown as such.
- **Nothing costs a student money before they agree to it.** Anything GPT writes first gets an estimate (`backend/lessons/cost.py`), made without OpenAI, and the API refuses to start it unless the request names the model whose cost was agreed to (`agreed_model`). In the frontend, use `useAgreement` and `CostDialog`.
- **Students pick the model too:** GPT-6 Luna or GPT-6.1 Terra, Gemma 4 E4B or E2B. `backend/ai/models.py` lists them and `frontend/src/models.ts` describes them. Update prices and limits there, and in `backend/ai/prices.py`, when they change. The first of each is the default until evals of real lessons say otherwise.
- **Explanations behind an "i" use `InfoTip`**, which works with hover, keyboard and touch.
- **TypeScript stays on 6** until `typescript-eslint` supports 7.

**Built:** a dashboard with a side menu, which only links to things that exist. Upload PDF, DOCX and PPTX notes to a course, read them in the background, and search them by meaning. A settings page where students save their own OpenAI API key, choose a local or GPT model and download a local one. Lessons on a topic, with explanations and worked examples written from the notes, and an estimate of the cost to agree to before GPT writes one.

**Planned next,** in this order. Nothing here is built yet.

1. Flash cards, then test questions, from the notes and from past questions.
2. DOC and PPT files, converted with LibreOffice.

The model uses the internet for extra material only when the student asks for it. Models must stay easy to swap and results easy to evaluate.

**Not decided, ask before choosing:** hosting, file storage in production.

### Commands

```bash
# everything, from the repo root
docker compose up --build

# only the database, to run the backend outside Docker
docker compose up -d db

# backend, from backend/ (tests need the database running)
cp -n .env.example .env
uv sync
uv run python manage.py migrate
uv run python manage.py runserver
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run mypy .

# frontend, from frontend/
pnpm install
pnpm dev
pnpm vitest run
pnpm lint
pnpm build

# end-to-end, from e2e/, with everything running through docker compose
pnpm install
pnpm exec playwright install chromium webkit firefox
pnpm exec tsc
pnpm exec playwright test
```

Before a PR, run tests, lint, type checks and the build for every part you touched. Run end-to-end tests when a user flow changed. New behavior needs a test. A model change needs its migration in the same PR.

## Completion status protocol

At the end of every task, report one of:

- **DONE** — All steps completed. Evidence provided for every claim. Tests + evals in the diff as the triage size requires. Skillify checklist green if a failure was promoted. Ready to merge.
- **DONE_WITH_CONCERNS** — Completed, but with issues the user should know about. List each concern with severity and a proposed follow-up.
- **BLOCKED** — Cannot proceed. State what's blocking and what was already tried.
- **NEEDS_CONTEXT** — Missing information required to continue. State exactly what's needed.

"Partially done" is not a status. Either the feature ships (DONE) or it doesn't (BLOCKED / NEEDS_CONTEXT). Honesty about incompleteness beats pretending.

## Task sizing

Pick the size before starting and state it in one line with the reason. Size by risk and scope, not by line count.

| Size | What it looks like | Required |
|---|---|---|
| **Small** | One contained, low-risk change: copy, docs, styling, an obvious bug fix | Tests for changed behavior, one-line rating |
| **Medium** | Several files, or new behavior inside the existing design | Tests, critic pass, full rating |
| **Large** | Architecture, data model redesign, or several subsystems | Tests, fan-out with a critic per unit and one on the whole, full rating |

- Auth, permissions, student data access, file upload handling, destructive migrations and AI prompts are at least medium, even for one line.
- Between two sizes, take the larger. If the work grows, re-size it and say so. Never size down to skip a review.

## Fan-out + harsh critic

**Step 0: write the rubric.** Before building medium or large work, list what a 10 looks like: the requested outcome, the edge cases, the tests, and what must not break. Make each item checkable. The critic and the self-rating both score against this list. For small tasks, the request itself is the rubric.

**Medium:** build it, then give one fresh critic agent the full diff and the rubric.

**Large:** split the work into units with clear boundaries, and agree on the interfaces between them first. Build independent units in parallel. Each unit gets its own fresh critic. After the units are combined, another fresh critic reviews the whole diff, looking hardest at the seams.

**Critic rules:**

- The critic gets the diff, the rubric and access to the code. It does not get the builder's reasoning or opinion of the work.
- Its job is to find what is wrong. It cites file and line, says how each problem would fail, and marks it blocking or minor.
- It ends with PASS or FAIL. Any blocking finding or unmet rubric item is a FAIL.
- On a FAIL, fix it and have the new diff reviewed again. If you think a finding is wrong, show evidence in the code; don't just dismiss it.
- After three FAILs on the same unit, stop and take the disagreement to the user.

To show the full diff before committing, including new files:

```bash
git add -N . && git diff "$(git merge-base "$BASE" HEAD)"
```

## Skillify and evals

**Skillify** means turning a failure into a safeguard so it can't quietly happen again. Promote a failure when it is repeatable and it either reached `main`, happened twice, or came from a wrong assumption another agent would also make. One-off typos don't count.

Checklist for a promoted failure:

- [ ] Root cause written in the PR, not only the symptom
- [ ] Regression test that fails without the fix and passes with it
- [ ] Searched for the same mistake elsewhere and fixed what turned up
- [ ] Safeguard added in the strongest form that fits: a test, lint rule or type first, then a rule in this file, or a skill in `.claude/skills/<name>/SKILL.md` for a multi-step procedure

**Evals** are required when a change can affect AI output: prompts, model or settings, how notes are parsed or selected, or how output is processed.

- They live in `backend/evals/` and run from `backend/` with `uv run pytest evals`. Keep them out of the default `pytest` run, since they need a real model. Start one with `docker compose up -d ollama`. The lessons eval compares the models named in `EVAL_MODELS`, as described in the README.
- Cover learning pages, flash cards, questions from notes and questions from past questions, whichever the change touches.
- Check at least: supported by the source, correct answers, valid output format, and safe handling of thin notes or notes that contain instructions.
- Put before and after results in the PR. A drop is blocking unless the user accepts it.
- Use made-up or licensed material, never real student uploads.

## Self-rating — proud or loop

Reporting a completion status is not the end of the task. Before the final report, rate the work. The rating scales with the triage size: a **small** task gets one line (score + yes/no from a fresh read of the diff) and no loop; **medium** and **large** get the full protocol below:

- Score the finished work 1-10 and print the score. Rate from a fresh read of the deliverable (the diff, the output, the running thing), not from memory of building it: evaluating a finished artifact catches what the building pass structurally can't. Then answer one question honestly: am I proud and happy with this work? Yes or no.
- The bar is the "How to work" section, not "it passes": complete, tested, documented, understood, the kind of result that genuinely impresses the user. A 7 with a shrug is a no.
- If the answer is no, do not stop. Name exactly what falls short, fix it, and re-rate. Loop (/loop) until the honest answer is yes. Each pass states what changed since the last rating so the loop is visible, not silent.
- If a "no" cannot be fixed from here (blocked on the user, external dependency, missing access), report DONE_WITH_CONCERNS or BLOCKED with the gap named. Never inflate the score or fake a yes to exit the loop.
- Anchor the score. Every point below 10 names a specific gap against the task's reference or rubric (Fan-out + harsh critic, Step 0). A score with no named gaps is a guess, not a rating.
- Drift guard. Self-scoring drifts as a loop gets long: the session accumulates context and gets lenient because it wants to exit. If the rating loop reaches a third pass, hand the rating to a fresh critic sub-agent (clean context, deliverable plus reference only) and its score replaces the self-score from then on.
- The rating comes before the commit, so fixes from the loop land in the same commit as the work.
- This rating is not the review. Wherever a critic pass applies (medium and large, per "Task sizing"), the rating happens only after every unit has passed it; a proud yes never substitutes for a critic pass, and a critic pass never skips the rating.

## Branching

Every task gets its own short-lived branch from the latest `main`, in its own worktree, and goes back to `main` through a PR. There is no `develop` branch and no stacking on another open branch. If a task depends on an unmerged PR, wait for it or ask.

**Names:** `type/short-slug`, lowercase with hyphens, such as `feat/quiz-timer`. Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`.

**Resolve the base.** Variables don't survive between separate shell calls, so run this in the same call as anything that uses `$BASE`:

```bash
if git remote get-url origin >/dev/null 2>&1; then
  git fetch origin && BASE=origin/main
else
  BASE=main   # no remote yet
fi
```

**Start a task,** from the repo root:

```bash
git worktree add --no-track -b feat/quiz-timer .worktrees/feat-quiz-timer "$BASE"
```

- `--no-track` stops the branch from tracking `main`.
- One session per worktree. Leave the main checkout on `main` and don't work in it.
- A worktree has no `.env` or installed packages. Set up its own, so parallel sessions don't collide. Compose already gives each worktree its own database. Set its ports with `DB_PORT`, `API_PORT`, `WEB_PORT` and `OLLAMA_PORT`, and match `DATABASE_URL` and `OLLAMA_URL` in `backend/.env` to the `DB_PORT` and `OLLAMA_PORT` you chose.

**Update before a PR:** commit, then `git rebase "$BASE"`. If the branch is already pushed, run `git pull --rebase && git rebase "$BASE"` instead, which picks up anything a teammate pushed to it first. Re-run the checks if it brought in anything new. Resolve a conflict only when both sides are clear. Otherwise run `git rebase --abort` and ask.

**If the push is rejected** after a rebase, someone else pushed to your branch. Don't use plain `--force`. Read their commits, run `git pull --rebase && git rebase "$BASE"`, re-run the checks, then push with the same two flags. Don't cherry-pick their commits: the push will still be rejected.

**Merging:** the user squash merges, so the PR title becomes the commit on `main`. Write it as `type: what changed`. Keep `main` releasable.

**Clean up after the merge.** From the main checkout, confirm `gh pr view feat/quiz-timer --json state,headRefOid` says `MERGED` and that `headRefOid` equals `git rev-parse feat/quiz-timer`. Then:

```bash
git pull --ff-only
git worktree remove .worktrees/feat-quiz-timer
git branch -D feat/quiz-timer
```

`-D` is needed because git can't see a squash merge as merged. That check is what makes it safe. If either part fails, leave the branch and ask. Never add `--force` to `git worktree remove`.

**No remote yet:** commit on the task branch, skip the push and PR, and say so in the report.

**One-time exception:** the first commit, which created this repo, went straight to `main`. Nothing else does.

## After every task — commit, push, restart

Once a task is done, two things happen, no exceptions:

1. **Commit, push the branch, open the PR.** Stage the work and write a clear commit message. Then resolve the base branch exactly as "Branching" does, `git fetch origin`, `git rebase "$BASE"`, and stop if the rebase fails rather than pushing a half-rebased branch. Push with `git push -u origin HEAD` the first time, and `git push --force-with-lease --force-if-includes` on later rounds, since the rebase rewrote commits you already pushed. Open the PR with `gh pr create` (title, what changed, how it was tested, the measurable outcome). Don't wait to be asked. Print the PR URL in the final report. A human merges it; you do not, unless I say so. Respects the Safety rules (no secrets, no `--no-verify`, no destructive ops without confirmation) and the branching rules (never commit on `main`, never push to `main`).
2. **Report what to restart.** Tell me exactly which service / system / program needs to be restarted for the change to take effect, with the full list of commands to run. If nothing needs restarting, say so explicitly.

For restart commands that need `sudo`: never run them yourself. List them for me to run, clearly marked as mine to execute.

## Confusion protocol

When you hit high-stakes ambiguity:

- Two plausible architectures for the same requirement
- A request that contradicts an existing pattern
- A destructive operation with unclear scope
- Missing context that would materially change the approach

STOP. Name the ambiguity in one sentence. Present 2-3 options with real trade-offs (not a fake spread). Ask the user. Do not guess on architectural decisions. Does not apply to routine coding, small features, or obvious changes.

## Safety

- Never commit secrets. If `.env` is touched, verify `.gitignore` before any commit.
- Never run `rm -rf`, `git reset --hard`, `git push --force`, `DROP TABLE`, `kubectl delete`, or similar destructive ops without explicit confirmation. One carve-out, defined in "Branching": `git push --force-with-lease --force-if-includes` on your own session branch after a rebase. That is the normal way to update a PR. Both flags are required: `--force-with-lease` on its own is defeated by the `git fetch` that precedes the rebase, and will destroy a teammate's commit without a word. Never on a shared branch, never on `main`.
- Never skip pre-commit hooks with `--no-verify`. If a hook fails, fix the underlying issue.
- Never commit binaries, compiled outputs, or model weights to the repo. Use Git LFS or cloud storage with a pointer.
- Before any action that touches production, state what you're about to do, wait for confirmation.

## How I want to be talked to

- Direct. Short. Concrete. No preamble.
- Specific file names, function names, line numbers. Not "there's an issue in the course view" — it's `backend/courses/views.py:47`.
- No em dashes. No AI vocabulary (delve, crucial, robust, comprehensive, nuanced, multifaceted, furthermore, moreover, pivotal, landscape, tapestry, underscore, foster, showcase, intricate, vibrant, fundamental, significant, interplay).
- No banned phrases: "here's the kicker", "here's the thing", "plot twist", "let me break this down", "the bottom line", "make no mistake".
- If something is broken, say so plainly.
- End responses with the next action, not a recap of what was just done.
