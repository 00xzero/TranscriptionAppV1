# Editor and exports

How the editor plays, edits, saves and exports. The rules to follow are in `AGENTS.md`.

The editor opens only completed transcripts (the page redirects others to `/transcripts`, and `/media-url` refuses them), because media preparation may replace and delete the upload until then. `app/(app)/editor/[id]/` is decomposed: `EditorScreen.tsx` plus focused hooks (`useEditorData`, `useEditorPlayback`, `useTranscriptSync`, `useSpeakerAssignments`, `useTranscriptSearch`, `useTranscriptMutations`, …) and a `scrollSyncMachine` that keeps the transcript scroll position in sync with audio playback.

## Loading

`useEditorData` reads the segments, speakers, words and audio link side by side. The text shows once the segments are in and the speakers read has settled, waiting at most 10 seconds more for it, and never waits for the audio or the words; if the speakers failed, segments show Unknown speaker until Retry. Text and audio fail separately, each with its own message and Retry. A text Retry is a whole new attempt, and answers from an earlier one are ignored. The audio link is given up on after 15 seconds.

A seek asked for before the audio is ready is kept and done once it is; Play goes to the player as soon as there is one. If the first file fails, `useAudioSessionRecovery` takes both over with the refreshed link. Once the audio has failed, whether its link or the file, the floating Play is a retry arrow (the toast fades, so this is the way back), spinning during a retry, and ±5 seconds is off until there is audio again; during a retry it can still be pressed, because some browsers load only after another Play. The player's place is as tall as the waveform from the start when one is coming, so the text doesn't move.

Find and Replace can be opened before the text is there. It then shows a retry arrow in place of the match count, never "0 matches", and searches what was typed once the text arrives.

A transcript that doesn't exist, or isn't this account's, shows "Transcript not found". A row that couldn't be read for any other reason is left to the messages above.

## Words, highlight and scrolling

Stored `words` are the fixed record of what the engine heard; each card aligns its (possibly edited) segment text against them with `core/transcript/word-alignment.ts` for click-to-seek and the playing-word highlight. The highlight is exact or off: a segment without stored words gets no highlight, and clicks fall back to an even spread across it. Text written without spaces (Japanese) is matched character by character and rejoined per word; engines mark such words `joinsPrevious`, so segment text keeps no spaces between them. The highlighted card and the playing word both follow a frame-accurate `playbackClock`; the scroll machine (timeupdate-paced, offset, held after seeks) drives scrolling only.

A line break (Shift+Enter) is part of the segment's text, and the reading view shows it as the field does.

## Splitting

Enter (or the scissors button) splits the segment being edited at the caret: `core/transcript/segment-split.ts` picks the cut, and `useSegmentSplit` waits for the database before showing it.

## Undo and redo

The editor has one undo/redo history in page memory (`useEditorHistory`) for typing, replacements, splits, speaker actions and the title, capped at 1,000 steps; Cmd/Ctrl+Z and the header's ↶ ↷ use it, and typing is grouped into steps as Word does (`core/editor/typing-steps.ts`).

## Saving and leaving

Every editor write (text saves, speaker actions, splits, titles) runs through one ordered queue (`useEditorWriteQueue`); a split saves pending text first, never on top of it. Writes never outlive the editor; leaving waits for them instead (`useLeaveEditor`). Every in-app navigation goes through `lib/recording/guardedNavigation.tsx`, which hands it to the open editor (`lib/editor/leaveGuard.ts`) while it has unsaved work: it goes once the queue is empty, and offers Stay or Leave without saving if a save fails or stalls. A title whose save was refused counts as unsaved work too, but is never sent again by itself, since it may have changed elsewhere. Reloading or closing the tab asks first. Browser Back/Forward can't be held: the editor sends its waiting drafts once as it closes, and says so, with their text to copy, if that fails. If they were typed on top of a save still on its way and that save lands first, the database refuses them; only then are they sent a second time, expecting that save's text (`ifLanded` in `draftEdits`). They go at once rather than wait for the earlier save, because with the editor gone nothing would warn of closing the tab.

## Lost answers and refreshes

Each write names what it expects to replace and recognises its own earlier success, so the editor resends one whose answer was lost until the database answers (`lib/editor/untilAnswered.ts`), showing "Reconnecting…" meanwhile; a resend that finds something else refreshes and clears the history. A refresh reads segments and speakers together (`get_editor_segment_snapshot`), so a segment never arrives without its speaker; the first load still reads them apart. Coming back to the tab refreshes these, the people and the meeting date.

## Exports

Export shaping is in `core/exports/`. One dialog (`ExportModal`) serves the editor, a row's menu and the ticked transcripts; what it exports is settled as it opens. An export reads the database, so from the editor it first saves what is waiting (`saveAll` in `useLeaveEditor`) and offers to export without what couldn't be saved. Dates in the file and its name are in the person's own time zone, which the dialog sends as `time_zone`; without one they are in UTC, never the server's zone. A transcript with a meeting date shows that day instead, the same in every zone and without a time of day.

## Chosen limits

Considered and left as they are:

- Browser Back during a save that then fails still closes the editor. The text is offered to copy (see Saving and leaving).
- A very long transcript's segments are read page by page: reading them in parallel showed the first card later. Coming back to the tab reads the text again, which took about 0.13 s for 10 hours of speech on a slowed CPU. Neither has been measured on a slow connection to the hosted database.
- `EditorScreen` stays one large component over focused hooks. Splitting it further, or tidying the segment card, waits for a change that needs it.
- Small audio gaps: Safari paused for more than 50 minutes, a load cancelled in its first moments, and a scrubber dragged while the audio file is being replaced.
