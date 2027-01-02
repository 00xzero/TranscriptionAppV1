# Settings

The dialog behind Settings in the account menu. The rules to follow are in `AGENTS.md`.

## Where things are

- `components/Settings/sections.ts` lists every section and every row. The rows and the search both read it.
- `components/Settings/` has the dialog and one file for each section, built from `Group`, `Row` and `Choice` (`parts.tsx`).
- `Sidebar` renders the dialog, since it owns the theme and the guards on signing out. The dialog opens once the account menu has closed, and signs out, or asks about deleting the account, once it has closed itself, because both may open a dialog of their own.
- **Nothing opens on top of Settings.** What needs a field or steps opens in its own row: `RowPanel` under it, or the field in the control's place. `ownEscape` makes Escape close that rather than Settings, and `useRowButton` gives the focus back to the button it came from, unless the person has moved on. What needs a dialog closes Settings first.

## Working, or a placeholder

A row marked `comingSoon` in `sections.ts` is a placeholder: `Row` shows "Coming soon" where the control would be and drops any control it is given, and search shows the tag too. Take the mark off when the thing works. Today's placeholders:

| Placeholder | What it needs first |
| --- | --- |
| Change email address | Two calls to WorkOS (`/email_change/send`, `/email_change/confirm`), which the installed SDK doesn't have. WorkOS unlinks a Google or Microsoft sign-in whose email no longer matches, so warn first: using it again would open a new, empty account |
| Notifications | A choice of how to tell people, and something to send with |
| Export your data | A background job that builds the download |

## The account

WorkOS keeps the name, the linked sign-ins and the sessions, and we hold no copy. Settings reads and changes them through `/api/account/*`, which all go through `forAccount` (`lib/account/request.server.ts`); the WorkOS calls are in `lib/account/account.server.ts`. WorkOS failing is a 502, never a 401.

- **Name.** WorkOS keeps a first and a last name, so the first word is one and the rest the other. Its separate `name` field is not used: setting it leaves those two as they were. The session cookie holds a copy of the person, so the route renews the session after saving; the page shows the new name itself (`showName`), since AuthKit learns it only at its next renewal. Another open tab shows the old one until it is reloaded.
- **Password.** After a reset link is asked for, the button counts down a minute before another (`usePasswordReset`). WorkOS sends an address three a minute and refuses the rest, and `requestPasswordReset` never says so, since on the sign-in page that could reveal who has an account. The wait is held above the dialog, so closing Settings doesn't end it; a reload does. On the sign-in page Send reset link and Send a new code wait the same minute (`nextEmailAt`), held by the form whichever address is asked for. The code's starts when its step opens, since one has just been sent, so a reload starts it again.
- **Connected accounts** can only be shown. WorkOS links Google and Microsoft itself, by email, when someone signs in with one, and has no documented call to link or unlink. So nothing there may look pressable. Whether an account has a password can't be read at all.
- **Devices** are WorkOS's active sessions, named from their user agent (`core/account/device.ts`). WorkOS doesn't say when one was last used. Every sign-in is one, so a browser can be listed more than once. Their ids stay on the server.
- **Sign out everywhere** ends the other sessions first and this one last, through the sidebar's usual sign-out and its guards (a recording, a delete, unsaved text). They are asked again once the others are out, as things are by then: a recording begun meanwhile, in this tab or another, keeps this browser signed in, and so does another tab having signed in as someone else. If any other is left, this browser stays signed in to say so. An ended session's token works until it runs out, up to five minutes, and then the page there covers itself as for any session that is over (`sign-in.md`).
- **Two-step verification** is a code from an authenticator app, asked for at every sign-in (`sign-in.md`). WorkOS keeps the app's key and we hold no copy: it is on when WorkOS lists a confirmed app (`lib/account/two-step.server.ts`). Setting up is three screens in the row: get an app, scan, enter the first code. The QR code is asked for as the first opens, and nothing changes until that code is right. The page carries the set-up between the two calls, sealed and bound to the person and their session for an hour; until then that session can still finish one it abandoned. Only one app at a time: sign-in asks for one of them, so a second could lock someone out. Turning it off takes a current code and removes every app, the one they have last. There are no backup codes and no remembered browsers, on purpose: someone who lost their phone writes to us (`lib/support.ts`, a placeholder until #278), and we press Reset under Multi-factor Authentication on their page in the WorkOS dashboard. The dashboard then says they must set up a new app at their next sign-in; with the setting on Optional they just sign in with their password.
- **Delete account** is immediate and permanent, confirmed by typing the email. It waits for the same guards as signing out, asked again at the click. `POST /api/account/delete` only marks the account, which locks it everywhere, and a job removes the rest (`database.md`). An answer that never came is not called a failure, since the account may be marked; asking again is safe. Afterwards the browser forgets the account's settings and signs out, naming its account as always. The connection listed in someone's Google or Microsoft account stays: we hold no token of theirs to revoke it with, and the privacy text says so (what to settle before launch is in #232). Left out on purpose: a waiting period, an undo, a goodbye email, and clearing what other browsers keep.
- List sessions without a `limit`: given one, the SDK's `autoPagination` stops after the first page.

## What is saved, and where

| Setting | Kept |
| --- | --- |
| Date and time formats, text size, font, width, whether the last options are remembered, the default options and project, key terms, starting speed, J and L, following the audio | In this browser, separately for each account (`settings:<our user id>`) |
| Which projects have their Sub-projects table closed (set on the project page, not in Settings) | The same |
| Which columns the tables of transcripts show, and their order (from the table's Columns menu, not this dialog) | The same |
| Theme, microphone | In this browser, for everyone who uses it, as before |
| The options last used | In this browser, for everyone who uses it (`lib/capture/transcriptionPreferences.ts`). What was last recorded with is kept apart, for when the last choice takes only uploads; a recording never replaces such a choice. Kept up to date even while they aren't remembered, so turning that on again has something to go back to |

`contracts/preferences.ts` holds the values and their defaults, and a value that can't be read falls back alone. `usePreferences` gives the defaults, with `ready` false, until it is known who is signed in.

Each write starts from what it reads in storage, so a tab that changes one setting keeps what another tab saved for the rest. Writes that overlap can still overwrite each other. If the browser refuses a write, the dialog says so, and the tab holds the refused settings, and only those, until a write that works stores them too or the tab is reloaded. A held setting is dropped as soon as the tab reads a different stored value for it, because another tab has saved something newer. The key terms are one setting.

## How they take effect

- **Dates on screen** go through `useDates()` (`lib/settings/DateFormats.tsx`), one reader of the setting for the whole app. `Automatic` leaves each place its own wording. A meeting's date is a plain day, with no time or time zone: write it with `calendarDay`, never `day`, which west of UTC gives the day before. Relative times ("3h ago"), exported files and the names given to recordings don't follow it.
- **Text size and font** are two CSS properties on the element around the transcript (`lib/settings/transcriptLook.ts`), so a change draws no segment again but the one being edited, whose field needs a new height. `EditorScreen` applies it through `keepReadingPosition`.
- **Starting speed** is read once, when a transcript opens. A speed picked there wins, and changing the setting leaves an open transcript alone.
- **Following the audio, off:** the scroll machine rests in `idle` instead of `following`. A jump from the Speakers panel still scrolls once, and Sync to audio follows until the reader scrolls away.
- **Key terms and the default options** are filled in once each time the capture window opens. Nothing can be sent before that, and changes there never reach Settings. The default options are used only while "Remember last options" is off, and are greyed out while it is on. When the engine chosen takes only uploads, a recording starts with another one and Settings says which.
- **The default project** is used when Capture isn't opened from inside a project. One that has been deleted counts as Unfiled.
- **The microphone test** lets go of the microphone when it is stopped, the section changes, the dialog closes, or a recording starts in another tab. Capture and Settings each have their own test but one saved choice (`lib/recording/preferredDevice.ts`): while neither listens, both show what is saved. A test never overwrites a choice made meanwhile in another tab.
- The editor's shortcuts wait while any dialog is open (`lib/dialogOpen.ts`).

## The privacy text

Every sentence in `PrivacySection.tsx` describes what the code does. Change them together with: `infra/deepgram/index.ts` (the opt-out), `infra/assemblyai/index.ts` (the EU address), `infra/elevenlabs/index.ts` (the US servers), `infra/speechmatics/index.ts` (the EU servers), `lib/inngest/functions/delete-engine-copies.ts` (deleting copies), `lib/transcripts/delete.server.ts` and `lib/account/delete-account.server.ts` (deleting an account). The lengths of time are the engines' own, and for database backups Supabase's (seven days on the Pro plan, without the files).
