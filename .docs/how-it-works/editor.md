# Editor and exports

How the editor plays, edits, saves and exports. The rules to follow are in `AGENTS.md`.

The editor opens only completed transcripts (the page redirects others to `/transcripts`, and `/media-url` refuses them), because media preparation may replace and delete the upload until then. `app/(app)/editor/[id]/` is decomposed: `EditorScreen.tsx` plus focused hooks (`useEditorData`, `useEditorPlayback`, `useTranscriptSync`, `useSpeakerAssignments`, `useTranscriptSearch`, `useTranscriptMutations`, …) and a `scrollSyncMachine` that keeps the transcript scroll position in sync with audio playback.

## Words, highlight and scrolling

Stored `words` are the fixed record of what the engine heard; each card aligns its (possibly edited) segment text against them with `core/transcript/word-alignment.ts` for click-to-seek and the playing-word highlight. The highlight is exact or off: a segment without stored words gets no highlight, and clicks fall back to an even spread across it. Text written without spaces (Japanese) is matched character by character and rejoined per word; engines mark such words `joinsPrevious`, so segment text keeps no spaces between them. The highlighted card and the playing word both follow a frame-accurate `playbackClock`; the scroll machine (timeupdate-paced, offset, held after seeks) drives scrolling only.

## Splitting

Enter (or the scissors button) splits the segment being edited at the caret: `core/transcript/segment-split.ts` picks the cut, and `useSegmentSplit` waits for the database before showing it.

## Undo and redo

The editor has one undo/redo history in page memory (`useEditorHistory`) for typing, replacements, splits, speaker actions and the title, capped at 1,000 steps; Cmd/Ctrl+Z and the header's ↶ ↷ use it, and typing is grouped into steps as Word does (`core/editor/typing-steps.ts`).

## Saving and leaving

Every editor write (text saves, speaker actions, splits, titles) runs through one ordered queue (`useEditorWriteQueue`); a split saves pending text first, never on top of it. Writes never outlive the editor; leaving waits for them instead (`useLeaveEditor`). Every in-app navigation goes through `lib/recording/guardedNavigation.tsx`, which hands it to the open editor (`lib/editor/leaveGuard.ts`) while it has unsaved work: it goes once the queue is empty, and offers Stay or Leave without saving if a save fails or stalls. A title whose save was refused counts as unsaved work too, but is never sent again by itself, since it may have changed elsewhere. Reloading or closing the tab asks first. Browser Back/Forward can't be held: the editor sends its waiting drafts once as it closes, and says so, with their text to copy, if that fails.

## Lost answers and refreshes

Each write names what it expects to replace and recognises its own earlier success, so the editor resends one whose answer was lost until the database answers (`lib/editor/untilAnswered.ts`), showing "Reconnecting…" meanwhile; a resend that finds something else refreshes and clears the history. A refresh reads segments and speakers together (`get_editor_segment_snapshot`), so a segment never arrives without its speaker; the first load still reads them apart.

## Exports

Export shaping is in `core/exports/`. An export reads the database, so the editor's dialog first saves what is waiting (`saveAll` in `useLeaveEditor`) and offers to export without what couldn't be saved.
