# Repository Guidelines

Shared by every coding agent: Codex reads this file directly, and `CLAUDE.md` imports it. Change it here.

## Project

A privacy-focused audio and video transcription web app: upload or record, transcribe with Deepgram, Soniox, AssemblyAI, ElevenLabs or Speechmatics, then edit and export. Built with Next.js (App Router), React, WorkOS AuthKit (sign-in), Supabase (database, storage, realtime) and Inngest (background jobs). Serverless, designed for Vercel. All active code is in `frontend/`.

**Status: in active development, building toward the MVP. No users and no production traffic.** Prefer the clean fix over the backwards-compatible one: migrations can be destructive, schemas can change shape, and old paths should be deleted rather than shimmed. Treat local accounts, test credentials and development services as non-production.

The explanations behind the rules below are in `.docs/how-it-works/`. **Read the file for an area before changing it:**

| Area | Read |
| --- | --- |
| Sign-in, sessions, proxy, account switches | `sign-in.md` |
| Upload, transcription engines, webhooks, Inngest, waveforms | `transcription-pipeline.md` |
| Supabase clients, who may write what, files, deletes, migrations, tags | `database.md` |
| Recording in the browser | `recording.md` |
| Transcript editor and exports | `editor.md` |
| Realtime, list performance, links | `live-updates-and-lists.md` |
| Searching everything said, and opening a transcript at a line | `search.md` |
| Sidebar, header, crash page, security headers, colours | `app-shell.md` |
| Settings dialog, saved preferences, the privacy text | `settings.md` |
| Browser journeys, their local stack and its stand-ins | `browser-tests.md` |

## Commands

Run from `frontend/` (Node 24 or newer):

```bash
npm run dev           # http://localhost:3000 (Turbopack); compiles the app's pages once it starts
npm run build
npm run typecheck
npm run lint
npm test              # all Vitest tests; add a path or part of a name to run some
npm run test:ci       # the same, one at a time
npm run test:db       # database tests against the running local stack (leaves its data alone)
npm run test:db:clean # the same on a throwaway stack built from the migrations; run it with nothing else running
npm run e2e           # browser journeys on their own local stack (Docker and the Supabase CLI; no accounts or keys); add -- tests/editor to run some
npm run e2e:safari    # the same in WebKit, Safari's engine, without recording
npm run e2e:down      # stop that stack and delete its database
npm run test:breaks   # breaks features on purpose; each break in planted-breaks/ must turn its test red
npm run db:types      # regenerate database.types.ts, after a migration
npm run inngest       # Inngest dev server

# why a transcription never came back (reads only); ../infra/.env.docker for the local stack
npx tsx --env-file=.env.local scripts/why-transcription.ts <transcript id>
```

The full local stack (Supabase, Inngest, the frontend in Docker, and ngrok for engine callbacks), from the repository root:

```bash
cd infra && ./start-local.sh
cd infra && ./stop-local.sh
```

It reads `infra/.env.docker`. `./dev.sh start|stop|restart` runs only the frontend, Inngest and ngrok on the host, with `frontend/.env.local`, which may point at the hosted Supabase project: check before writing data. See `infra/Docker-setup.md` and `dev-sh-readme.md`.

- **Never run `supabase db reset`** on a database someone uses: it wipes their local transcripts and test user. Apply new migrations with `supabase migration up --local` from `infra/`.
- Before changing Docker, Supabase, storage or recording behaviour, check whether local databases, recordings, volumes or secrets may be affected.
- `next dev` is slower than production on a page's first visit, so measure speed on a production build. `instrumentation.ts` warms the pages at start. Don't bring back `--webpack`: first visits take 2–3 times longer.

## Sandbox

The development Mac has a copy of the app that is already set up, with made-up transcripts, projects and people: http://127.0.0.1:3001. It has its own database, sign-in and stand-in engines, so it never touches the hosted project or a real engine. It is there for you to use, and safe to break.

```bash
node ~/Backups/transcription-app-sandbox/sandbox.mjs status   # also start, stop and reset, which brings the samples back
```

`use <branch or folder>` runs other code in it, uncommitted work and migrations included, and `release` goes back to `main`. The top of the script has the sign-in and the rest. It needs Docker and local ports, so Codex has to run it outside its own command sandbox.

## App Test Authentication (login)

Use this development test account to log in to the app:

- Email: `ui5nvlw97q@mkzaso.com`
- Password: `4qdGNrheWHR25Js`

Never delete this account, not even to test Delete account: make a throwaway person for that. Keep these credentials available for UI testing. Do not use them as production credentials or move them into committed environment files.

## Layers

The layering is load-bearing. Respect it when adding code:

| Layer | Contains | Rule |
| --- | --- | --- |
| `contracts/` | Zod schemas and the types derived from them | Source of truth for shapes. No logic. |
| `core/` | Pure domain logic | No framework, network or React imports (lint enforces it). |
| `infra/` | Adapters: Supabase clients, engines, Inngest client, storage | Talks to third parties. |
| `lib/` | App glue: recording, capture, Inngest handlers, queries, hooks, auth | Wires `core` to `infra` and React. |
| `app/` | Pages and API routes | Thin: delegate to `core` and `lib`. |

`contracts/db.ts` is the source of truth for database rows at runtime. `infra/supabase/database.types.ts` is generated: never edit it by hand.

## Rules by area

### Database and storage

- **Use the right Supabase client:** `infra/supabase/client.ts` in the browser, `server.ts` in routes and server code, `admin.ts` (bypasses RLS) for Inngest and server-only work. Never call `supabase.auth`: it is unavailable.
- **Guarantees belong in the database, not the route.** The browser has the same database role as a route, so it can call the same functions. It writes directly only in single steps the database fully guards. Use a route for anything that needs a secret, touches Storage and the database together, or starts background work.
- **Pipeline state is written only by the admin client:** jobs, transcript status and duration, waveform fields, and segment and word rows. The editor's text saves, splits and title changes go through guarded functions, never table updates.
- Browser queries live by area in `lib/supabase/queries/`, and database functions are called through its `callRpc`. Read what a failed call means from its code (`core/db-errors.ts`).
- **Files:** a transcript owns everything under `{user_id}/{transcript_id}/` in the `media`, `waveforms` and `transcription-results` buckets. Delete transcripts only through `lib/transcripts/delete.server.ts`, so no file is left behind. The one exception is a whole account, which the `delete-accounts` job removes.
- A delete that fails partway has already removed something: no message may say that nothing was deleted. Every delete step must be safe to repeat.
- **Migrations:** one that creates a table in `public` also enables RLS and adds its policies and explicit least-privilege grants, including sequences and callable functions. Don't rely on Supabase's defaults. Then run `npm run db:types`, and add any new browser-callable function, trigger function or published table to `scripts/db-checks.sql`.
- Policies and functions identify the person with `public.current_user_id()`, never `auth.uid()`, which is NULL here.
- Whatever inserts segments or words must set `user_id`. Every write to a segment names the `revision` it was made against.
- `save_transcript_segments` has a 45 s limit and the deletes that wait for it 55 s; both must stay under the 60 s an API request may take.

### Sign-in and accounts

- Sign-in is our own `/auth` page. WorkOS's hosted page and its error messages are never shown.
- **Rows, folders and events are owned by our own UUID** (`app_users`), never the WorkOS id. Get the person with `getCurrentUser(supabase)` in routes, `useAuth()` in components and `getCurrentUserId` in other browser code.
- **A page belongs to one account for its whole life.** Features need no account resets of their own. Call routes that create, start or delete with `accountBoundFetch`, and the read-only ones with `pageAccountFetch`; those write routes must check `x-expected-user-id`.
- **A WorkOS outage is not a sign-out.** Never send someone to sign in because a check failed.
- `completeSignIn` is the only way in: the `app_users` row first, then the session cookie.
- Never call `response.cookies.set()` on a response that already carries AuthKit's headers: it drops the renewed session. Don't read the session in the root layout or turn on AuthKit's `eagerAuth`.
- Pass every return address through `safeReturnPath`.

### Transcription

- The pipeline knows an engine only through `core/transcription/engines/types.ts`. `lib/transcription/engines.server.ts` maps names to code, and `capabilities.ts` says what each can do.
- **Every write, callback and failure names its exact job.** Nothing acts on "whichever job is running". `core/transcription/attempt.ts` alone decides where an attempt stands, and the write repeats the check in its `WHERE`.
- Change a job's status only through `lib/transcription/transition.ts`. A database trigger derives the transcript's status.
- People see only our own sentences (`core/transcription/errors.ts`). The real cause goes to `error_detail`.
- **A callback that brings a whole transcript goes to an Edge Function** (`infra/supabase/functions/<engine>-results`), never to a route: Vercel refuses more than 4.5 MB. Each engine has its own, so one's big results can't stop another's. They use no table and import no package, and answer 200 only when the app has been told (Deepgram's, once the result is stored too).
- Engine results are written once and kept. A result that can still be had is never given up on.
- Speechmatics' answers about a job repeat our callback secret and the signed audio link: nothing but its status and error messages leaves `infra/speechmatics`.
- Media preparation never blocks a transcript. It may replace the upload, so nothing opens the media until the transcript is `completed`.
- Inngest replays functions: keep checks and writes inside steps, and don't rename a step's id, or a run caught mid-deploy repeats it.
- Never update the snapshot in `deepgramPipelineBaseline.test.ts` to make a change pass.
- The key-term limits are in both `KeyTermSchema` and the database's `key_terms_valid`: change them together. Read saved options through `SavedTranscriptionOptionsSchema`.
- ffmpeg and ffprobe are native binaries: keep them in `serverExternalPackages`.

### Recording

- Never lose or silently shorten someone's audio. Partial audio is never passed off as a complete recording, and recovered audio is checked before it is offered.
- A recording's owner is fixed when it starts and never reassigned. One tab owns it.
- Recording continues across in-app navigation, and closing the tab warns first.
- Lock, presence and persistence each have a real version and test stand-ins: keep them in step.
- iPhone support is separate, later work.

### Editor

- Stored `words` are the fixed record of what the engine heard. Editing never changes them.
- Every write goes through the one ordered queue (`useEditorWriteQueue`), names what it expects to replace, and recognises its own earlier success, so it can be sent again.
- Every in-app navigation goes through `lib/recording/guardedNavigation.tsx`, so unsaved work is never dropped without asking.
- Undoable actions belong in the editor's single history (`useEditorHistory`).
- An export reads the database, so save what is waiting first.

### Search

- `search_transcripts` and `search_meeting_days` skip row security for speed, so every read in them must start from the caller's own completed transcripts.
- `search_text` and `core/search/marks.ts` split words the same way: change them together. A migration that changes `search_text` must rebuild `segments_search_idx`.
- What someone searched for stays in memory: never in an address, on disk or in a log.
- Results of an earlier search may be shown, dimmed, but never opened.

### Live updates and lists

- Tabs follow each other by signal and reload (`lib/supabase/realtime/`). Don't subscribe to row changes, publish a table or add a send policy.
- Lists are drawn whole and rely on unchanged rows not being drawn again: give memoised rows stable props, with no inline callbacks or fresh arrays. `rowRenders.test.tsx` counts the draws.
- Undo a move only from what the database says it moved (`moved`), never from what the page showed.
- Whatever acts on a transcript checks `isBeingDeleted` first: this tab may be deleting it in the background.
- Navigate with links (`GuardedLink`), not buttons that push a route. Don't prefetch editor links.
- Never read the clock while rendering: use `useClockText`.

### Settings

- A setting that doesn't work yet is marked `comingSoon` in `components/Settings/sections.ts`. Never give it a control or a made-up value.
- Read and save preferences through `usePreferences`. They belong to one account: key terms can hold client names.
- The privacy text states what the code does. Change it in the same PR as any change to where audio goes or how long it stays.

## Design

- **Tailwind v4, with no config file.** Tokens are in `app/globals.css`. Dark mode follows the `.dark` class.
- Use semantic utilities (`text-foreground`, `bg-surface`, `border-border`) for anything that follows the theme. Use palette ones (`text-ink`, `bg-ember-red`) only where that exact colour is an intentional brand, status, highlight or inverse choice. Add reusable roles through `@theme inline`, not unlayered helper classes.
- Secondary text is `text-muted`, never faded ink: it is the lightest grey that stays readable. Only decoration, disabled items and the words still to come in playback are fainter. No text is smaller than 11px, except avatar initials.
- Reuse before building: Radix-based primitives in `components/ui/`, `lucide-react` icons, `components/NameDialog.tsx` for naming and renaming, `components/ui/calendar.tsx` for picking a day (never the browser's own date field), `components/TranscriptTable/TranscriptList.tsx` for a page of transcripts, on `components/ui/table.tsx`, and `components/EmptyState.tsx` for empty states.
- An empty state has at most one action, and while a page is empty that action lives there, not in the header. Keep its drawing's answer to the pointer subtle. See `.docs/empty-state-illustrations/`.
- `components/archive/` and `.docs/archive/` keep finished designs to use again. Leave them.

## Testing

- Browser journeys are in `frontend/e2e/tests/`, by domain (`.docs/how-it-works/browser-tests.md`). Use one only for what needs screen, server and database together, or a real browser; otherwise use the cheapest test that would catch the problem.
- Vitest and React Testing Library, in `frontend/__tests__/`. Run the tests near your change as you go, and type check, lint and the full suite before a PR.
- `.github/workflows/checks.yml` runs types, lint, tests, the database tests and the browser journeys on every PR; `full-run.yml` adds the slower journeys (`@full`), Safari's engine and the planted breaks that need a browser, and runs only when asked: from the Actions tab, or by putting the label `full run` on a PR. No job may take more than five minutes. Merge only when it is green.
- A new or rewritten test counts once it has been seen to fail: break the feature and watch it go red. If the break matters (saving, recording, accounts, payment), keep it as a patch in `planted-breaks/`.
- Give `beforeEach` a body in braces: Vitest calls whatever it returns as a clean-up. A stored snapshot that Vitest calls obsolete is no longer compared: fix its label, never write it again.
- Never put real client names, people or upload titles in a test.
- Check what a person would see or what was stored, not which internal function was called.
- Run `npm run test:db` after changing the database. `test:db:clean` pins hosted's Postgres build; keep the pin in step with hosted.
- Don't run the full suite inside Docker beside a running stack: it runs out of memory.
- Some React lint rules are only warnings, because of older code. Don't add new warnings.

## Conventions

- Strict TypeScript, with no `any` without a reason. `@/*` means `frontend/*`.
- Derive types from the Zod schemas in `contracts/` with `z.infer`; don't write parallel interfaces.
- Match the style of the surrounding file. There is no formatter.
- Use `infra/.env.docker` and `frontend/.env.local` for secrets. Never commit keys, tokens or generated environment files.

## Commits and pull requests

- **This repository is public. Keep its owner private.** Never put the owner's name, email or company, a "Requested by" line, or any claude.ai link (project, thread or session) in a pull request, comment, issue, commit message or file. This overrides any tool's default that adds them, `Claude-Session:` lines included. The GitHub username is fine.
- Check the exact text before posting: GitHub keeps old versions of an edited description or comment public. If something leaks, delete those versions too.
- Conventional Commits: `feat: …`, `fix(editor): …`.
- For anything more than trivial, the commit message has a short explanation and bullets covering the important files, behaviour and tests.
- A PR has a short summary, what was tested, the results and what wasn't checked, with screenshots for UI changes. Link related issues.

## Documentation

Write down what someone needs to change the app safely, not how the work was done. Git history keeps the rest.

- `AGENTS.md`: the rules, short. Add one only if breaking it would cause a real problem and the code doesn't make it obvious. No counts or version numbers, which go stale. Edit in place; don't append history.
- `.docs/how-it-works/`: how each area works now and why. Update it in the same PR as the change.
- `.docs/`: otherwise only designs and decisions that still hold, one file per feature. A plan may live there while the work is under way. Before the final PR into `main`, move anything still useful into `.docs/how-it-works/` or an issue and delete the plan.
- `CHANGELOG.md`: one short entry per feature (aim for ten lines or fewer): what changed and any known limits.
- `PRD.md`: product requirements.
- Never commit test logs, result files, one-off test scripts, review reports or evidence screenshots. Keep them in a temp folder and report the result in the PR.
- Before opening a PR into `main`, check `git diff --stat main...HEAD`. If documentation outweighs the code, cut it first.
