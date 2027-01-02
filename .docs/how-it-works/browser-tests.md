# Browser tests

Playwright drives a production build of the app in Chromium, against real Supabase, Inngest and ffmpeg. Only WorkOS and the transcription engines are stand-ins, so a run costs nothing and needs no keys, tunnel or account.

## The stack

`npm run e2e` starts what is missing and leaves it running, so the next run starts in seconds; `npm run e2e:down` removes it. `e2e/stack/stack.mjs` owns it:

- It has ports of its own (the app 3100, the stand-ins 3101, Inngest 8388, Supabase 564xx) and a Supabase project of its own, built from the migrations, so it never touches your local data and can run beside your usual stack.
- The app is built from a copy that leaves out every `.env` file, with settings from `e2e/stack/config.mjs` only. It refuses to start if any address is not on this machine and one of these ports.
- It rebuilds the app only when its code or settings changed, and Supabase only when the migrations, the functions or `config.toml` did.
- The functions that receive results run in it too, so Deepgram's and ElevenLabs's callbacks take the same way as on a deployment.
- Every start checks that Inngest can reach the app (`host.docker.internal`, not `127.0.0.1`, from its container). Without that link every transcript stays queued.
- On GitHub, `services` and `build` do its slow parts side by side before the first test (`.github/actions/browser-tests`).
- Its key, build, logs and process ids are in `~/.cache/transcription-app-e2e`.

Supabase reads the WorkOS stand-in's signing keys while it starts, from the machine rather than from a container, so the stand-ins start first and the key is kept between runs.

## The stand-ins

- `fake-workos.mjs` knows accounts, names, linked providers, passwords, emailed codes, resets, authenticator apps and sessions, and answers errors in WorkOS's own shapes. A test can put one account's session in an outage or end it. A browser that went through Google or Microsoft is remembered there, so going again is a returning person. Once a person is deleted their address is free again, and their logout page is blank, as at WorkOS.
- `fake-engines.mjs` checks each request carries that engine's own key, fetches the audio from its link, then calls back with a result captured from the real engine (`__tests__/fixtures`), trying again for about 22 seconds as Deepgram does. `account.engine('fail', 'complete')` says what that account's next jobs do.
- `DEEPGRAM_API_URL`, `SONIOX_API_URL`, `ELEVENLABS_API_URL` and `SPEECHMATICS_API_URL` point the app at them. They accept only this machine's own address and are refused on any deployment (`infra/engine-address.ts`).

Whether the real engines still behave this way is not something these tests can show.

## Safari

`npm run e2e:safari` runs the same journeys in WebKit, the engine Safari is built on (`npx playwright install webkit` first). It is part of the full run, not of every pull request. It leaves out recording, since WebKit has no pretend microphone, and playing the audio (`@not-webkit`): on Linux WebKit has a sound system of its own, which often takes a recording to end after a quarter of a second. The pages are asked for no movement there, because without a graphics card WebKit redraws the whole page for every frame of it. It is not Safari itself: the Mac's audio, microphone and file handling still need a person to try them.

WebKit reports a request that begins as its page is left ("due to access control checks") as a page error even when the page catches it, so the journeys ignore that one message there.

## Writing one

- Each test gets a new account, signed in through the real form (`e2e/fixtures.ts`), so tests run side by side. Steps many tests share are in `e2e/steps.ts`.
- Find things by role and label, never by styling. Wait for what you need, never for a time.
- Check the result a person would see, or what was stored (`db`, `storedFiles`). `db` passes every permission: use it to check, not to do what a person would do.
- Spoil a request with `page.route` to test a failed or lost save.
- Tag a slow or rarely broken journey `@full`: it stays out of the pull-request run and in the full one.
- Every journey fails if the page throws an error that nothing catches, such as a server page that doesn't match the browser's.
- No job on GitHub may take more than five minutes. When one gets near it, make the tests quicker or share them between more machines (`--shard`, `--part`); each machine costs about two minutes of setting up.
- Nothing is retried. A test that fails now and then is fixed or taken out.
- Every failed journey attaches "transcriptions": its account's jobs as the database and the engine stand-ins hold them. Read it first when a transcript never came back.
- A failure keeps its trace: `npx playwright show-trace test-results/…/trace.zip`. In a pull request, traces and logs are in the run's artifacts. Those traces have each page as it was, step by step, but no film.
