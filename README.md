# TranscriptionAppV1

A privacy-friendly transcription app built on Next.js, Supabase, Inngest, and a choice of five speech-to-text engines: Deepgram, Soniox, AssemblyAI, ElevenLabs and Speechmatics. It supports uploads and browser recording, asynchronous transcription, speaker diarization, inline transcript editing, project organization, key terms, and exports (DOCX, VTT, Markdown, and plain text).

## Current Stack

- Frontend and API routes: Next.js 16 App Router, React 19, TypeScript 6, Tailwind CSS 4
- Runtime: Node.js 24 or newer and npm
- Auth: Custom sign-in page with WorkOS AuthKit sessions
- Data/Storage/Realtime: Supabase (Postgres with RLS, Storage, Realtime)
- Background jobs: Inngest
- Speech-to-text, chosen per transcript: Deepgram (Nova-3, Nova-3 Medical, Nova-3 Pharma or Whisper Large), Soniox (v6), AssemblyAI (STT-3.7 or Universal-2, EU servers), ElevenLabs (Scribe v3, US servers) or, for uploads only, Speechmatics (Enhanced or Melia 1, EU servers)
- Local infrastructure: Supabase CLI, Docker Compose, and optional ngrok

## Repository Layout

- `frontend/`: Next.js app, API routes, Inngest functions, Vitest tests
  - `contracts/`: Zod schemas — single source of truth for all runtime-validated types
  - `core/`: Pure domain logic (transcription, segments, exports, rate limiting)
  - `infra/`: External service adapters (Supabase client factories, the engines, Inngest)
  - `lib/`: Cross-cutting utilities, recording state, Supabase queries/realtime, and shared hooks
  - `components/`: React UI components
  - `app/`: Next.js App Router pages and API routes
  - `__tests__/`: Vitest and Testing Library tests
  - `scripts/`: Local smoke tests, maintenance scripts, and result inspection tools
- `infra/`: local stack scripts (`start-local.sh`, `stop-local.sh`), Supabase config, Docker Compose
- `.docs/`: design documents that still apply

## Prerequisites

- Node.js 24+
- npm
- Docker Desktop
- Supabase CLI
- ngrok (required for Deepgram callbacks when using the local Docker workflow)

## Local Development (Recommended)

Use the full local stack (Supabase + Docker Compose + optional ngrok):

```bash
cd infra
./start-local.sh
```

What `start-local.sh` does:

- Starts Supabase from `infra/supabase`.
- Creates `infra/.env.docker` from `infra/.env.docker.example` if missing.
- Injects the local Supabase keys into `infra/.env.docker`.
- Ensures the local media proxy settings exist.
- Runs the Supabase functions that receive Deepgram's and ElevenLabs' results, with their secrets from `.env.docker`.
- Starts the Inngest and frontend containers.
- Starts ngrok when it is installed and writes the callback URL into `.env.docker`.

Set `DEEPGRAM_API_KEY` in `infra/.env.docker` before starting transcription. The
local script sets `DEEPGRAM_USE_PROXY` to `true` when it is absent, for the Docker
workflow; an existing value such as
`DEEPGRAM_USE_PROXY=false` is left unchanged. If ngrok is unavailable, the app still starts, but
Deepgram callbacks and transcription will not complete.

### Offline startup

Before travelling, prepare the cached images and frontend dependencies while connected:

```bash
cd infra
./start-local.sh --prepare-offline
```

After preparation, the stack can be stopped normally. Start it later without connectivity using:

```bash
cd infra
./start-local.sh --offline
```

Offline mode starts the frontend, Inngest, and local Supabase services without
building images, pulling images, or refreshing npm dependencies. It skips ngrok,
the Supabase function that receives results (its runtime downloads what it starts
with), so transcription is unavailable. Run
`--prepare-offline` again after changing `package-lock.json`, the frontend Docker
image, the Inngest image, or the Supabase CLI version.

After first start, update `infra/.env.docker` with:

- `DEEPGRAM_API_KEY` (required for transcription).
- `DEEPGRAM_WEBHOOK_SECRET` (our own hex secret; Deepgram sends it back as Basic Auth on every callback). `start-local.sh` generates it when missing.
- `DEEPGRAM_CALLBACK_URL` if you are supplying an ngrok URL manually.

Restart frontend after env updates so changes are picked up:

```bash
cd infra
docker compose -f docker-compose.dev.yml up -d --build frontend
```

After changing a webhook secret, restart the whole stack instead
(`./stop-local.sh`, then `./start-local.sh`): the functions that receive results
have the secrets too, and read them only as Supabase starts.

Service URLs:

| Service | URL |
|:--|:--|
| Frontend | http://localhost:3000 |
| Supabase API | http://localhost:54321 |
| Supabase Studio | http://localhost:54323 |
| Inbucket (local email) | http://localhost:54324 |
| Inngest Dev Server | http://localhost:8288 |
| ngrok Inspector | http://localhost:4040 |

Stop everything:

```bash
cd infra
./stop-local.sh
```

## Local Development (Without Docker)

This workflow starts the frontend and Inngest directly. Supabase must already be
running separately, for example with `supabase start` from `infra/`.

Create the local frontend environment and install dependencies:

```bash
cd frontend
cp .env.example .env.local
npm ci
npm run dev
```

Set the Supabase URL and anon key in `frontend/.env.local` from `supabase status`.
Keep `INNGEST_DEV=1`; otherwise the Inngest v4 CLI can default to cloud mode.

In another terminal:

```bash
cd frontend
npm run inngest
```

The optional root helper script starts only the frontend, Inngest, and ngrok. It
does not start Supabase or Docker:

```bash
./dev.sh start
./dev.sh stop
./dev.sh restart
```

## Environment Variables

Use these templates:
- Docker local stack: `infra/.env.docker.example` -> `infra/.env.docker`
- Non-Docker frontend local: `frontend/.env.example` -> `frontend/.env.local`

Commonly used vars:

- `INNGEST_DEV=1` for non-Docker local development with Inngest v4
- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` for trusted maintenance/smoke scripts
- `NEXT_PUBLIC_APP_URL` (normally `http://localhost:3000` locally)
- `SONIOX_API_KEY` and `SONIOX_WEBHOOK_SECRET`, `ASSEMBLYAI_API_KEY` and `ASSEMBLYAI_WEBHOOK_SECRET`, `ELEVENLABS_API_KEY`, `ELEVENLABS_WEBHOOK_ID` and `ELEVENLABS_WEBHOOK_SECRET`, `SPEECHMATICS_API_KEY` and `SPEECHMATICS_WEBHOOK_SECRET`, to use those engines
- `DEEPGRAM_API_KEY` and `DEEPGRAM_WEBHOOK_SECRET` (hex, `openssl rand -hex 32`; a deployment needs it set before it goes live)
- `DEEPGRAM_CALLBACK_URL` for the app's public address in development, which every engine uses
- `SUPABASE_FUNCTIONS_REGION` to keep the function that receives Deepgram's results in one region
- `DEEPGRAM_USE_PROXY` for the local media proxy
- `DEEPGRAM_CONCURRENCY_LIMIT`
- `TRANSCRIPTION_TIMEOUT_MINUTES` and `RATE_LIMIT_MODE`
- `WEBHOOK_HEALTHCHECK_SECRET` for the webhook health endpoint

### The functions that receive results

Deepgram and ElevenLabs send whole transcripts, which can be too big for the
app's own server, to a function each in `infra/supabase/functions`. A deployment
needs them before the app:

```bash
cd infra
supabase functions deploy deepgram-results elevenlabs-results
```

They have three secrets of their own (`supabase secrets set`):

- `APP_URL`, the app's public address with no path, such as `https://app.example.com`
- `DEEPGRAM_WEBHOOK_SECRET` and `ELEVENLABS_WEBHOOK_SECRET`, the same as the app's.
  An engine the app doesn't use needs neither its secret nor its function.

The functions have one app to tell, so each running app needs a Supabase project
of its own. With `./dev.sh` and a hosted project, `APP_URL` is the ngrok address.

To switch an app that is already running, let every transcription finish first
(no job queued or running, and no Inngest run open). Then:

1. Set the secrets and deploy the functions, then deploy the app.
2. In ElevenLabs, make a webhook for speech to text that points at
   `https://<project>.supabase.co/functions/v1/elevenlabs-results`, with
   retries on.
3. Put its id in the app's `ELEVENLABS_WEBHOOK_ID`, and its secret in
   `ELEVENLABS_WEBHOOK_SECRET` of both the app and the functions. Then deploy the
   app again: a running deployment keeps the settings it was built with. A
   callback signed with another secret is refused, and ElevenLabs may not send
   it again; the timeout job then fetches the result within 20 minutes or so.

To go back to an earlier version of the app, let every transcription finish first
too: that version doesn't look for a result it was never told of, and would show
the transcript as failed until someone starts it again. Then point ElevenLabs'
webhook back at the app.

## Testing

From `frontend/`:

```bash
npm test
npm run test:ci
npm run test:db        # needs the local stack running
npm run test:db:clean  # builds a throwaway stack
npm run typecheck
npm run lint
npm run build
```

For a one-off coverage report:

```bash
npm run test:ci -- --coverage --coverageReporters=text-summary
```

## Useful Commands

Tail local Docker logs:

```bash
cd infra
docker compose -f docker-compose.dev.yml logs -f
```

Reset the local Supabase DB. This deletes everything in it, including your test
account and transcripts; to apply new migrations and keep your data, run
`supabase migration up --local` from `infra/` instead:

```bash
cd infra/supabase
supabase db reset
```

## Documentation

- Product requirements: `PRD.md`
- Change history: `CHANGELOG.md`
- Working on the code: `AGENTS.md` (`CLAUDE.md` imports it)
- How each area works now: `.docs/how-it-works/`
- Design documents that still apply: `.docs/`
