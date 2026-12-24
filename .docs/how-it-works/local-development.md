# Local development

Why the dev server is set up as it is. How to start it is in `AGENTS.md` and `infra/Docker-setup.md`.

## Dev server speed

`next dev` compiles a route on its first visit, which production never does, so don't judge the app's speed by it: measure a production build. To keep first visits quick, `instrumentation.ts` compiles the app's pages in the background each time the dev server starts (`lib/dev/warm-routes.ts`, through Next's own `/_next/mcp` tool; the log says "Warmed 8 of 8 pages" and names any that don't compile). API routes compile when used: warming them saved only 0.1–0.3 s each. Don't pin `--webpack` again: it made first visits 2–3 times slower even without the warm-up, and webpack drops pages left idle for a minute.

## Database tests

`npm run test:db` runs `scripts/db-checks.sql` (grants, policies, `search_path`, publication), every `scripts/smoke-test-*.sql`, the concurrency tests and the generated-types check. A new browser-callable function, trigger function or published table must be added to the lists in `db-checks.sql`. `test:db:clean` pins hosted's Postgres build: a newer local image crashes when a role calls a function it may not execute.

## Left as they are

Considered and decided against, so they needn't be raised again without a new reason:

- **No central settings module.** Each area reads its own environment variables, with the common ones in `frontend/.env.example`.
- **`package.json` mixes exact and caret versions.** The lockfile fixes what is installed.
- **The recording session is reset before every test**, in files that never record too. It costs about 0.04 s a file.
- **Dependabot sends security alerts but opens no pull requests.** Updates are made by hand.
