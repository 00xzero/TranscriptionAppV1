# Local development

Why the dev server is set up as it is. How to start it is in `AGENTS.md` and `infra/Docker-setup.md`.

## Dev server speed

`next dev` compiles a route on its first visit, which production never does, so don't judge the app's speed by it: measure a production build. To keep first visits quick, `instrumentation.ts` compiles the app's pages in the background each time the dev server starts (`lib/dev/warm-routes.ts`, through Next's own `/_next/mcp` tool; the log says "Warmed 8 of 8 pages" and names any that don't compile). API routes compile when used: warming them saved only 0.1–0.3 s each. Don't pin `--webpack` again: it made first visits 2–3 times slower even without the warm-up, and webpack drops pages left idle for a minute.

## Database tests

`npm run test:db` runs `scripts/db-checks.sql` (grants, policies, `search_path`, publication), every `scripts/smoke-test-*.sql`, the concurrency tests and the generated-types check. A new browser-callable function, trigger function or published table must be added to the lists in `db-checks.sql`. `test:db:clean` pins hosted's Postgres build: a newer local image crashes when a role calls a function it may not execute. The committed types match what Supabase CLI 3.8.0 writes, the version the PR checks use; others write the file differently.

## The Edge Functions

There are two in `infra/supabase/functions`, `deepgram-results` and `elevenlabs-results`: in each, `index.ts` reads its settings and `receiver.ts` does the work, with what they share in `_shared`. They use web APIs and `node:crypto` and import nothing else, so their tests run in Node beside them (`npm test` and `npm run typecheck` include them). `start-local.sh` writes their settings to `infra/supabase/functions/.env` from `.env.docker`, and Supabase reads them as it starts: after changing a secret, stop and start the stack. The runtime downloads its own parts on a first start, so offline mode leaves them out. A deployment needs them, with their secrets, before the app that uses them.

## Planted breaks

`npm run test:breaks` proves the tests catch breakages. Each patch in `planted-breaks/` breaks one feature and names the test that must fail (and, for a browser test, the line it must fail on, so a stack that is down never counts as a catch); `scripts/planted-breaks.mjs` applies them one at a time to a throwaway copy. Each break's test must first pass unbroken, so a test that is already red never counts either; the full run leaves that to the journeys that pull requests run. A patch that no longer applies fails every run, whichever breaks it was asked for: rewrite it against the new code rather than deleting it. The copy holds only `frontend/`, so the Edge Functions have no planted breaks.

## Left as they are

Considered and decided against, so they needn't be raised again without a new reason:

- **No central settings module.** Each area reads its own environment variables, with the common ones in `frontend/.env.example`.
- **`package.json` mixes exact and caret versions.** The lockfile fixes what is installed.
- **The recording session is reset before every test**, in files that never record too. It costs about 0.04 s a file.
- **Dependabot sends security alerts but opens no pull requests.** Updates are made by hand.
