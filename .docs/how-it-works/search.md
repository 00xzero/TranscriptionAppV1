# Recall search

Search across everything said in a person's finished transcripts, in a dialog opened from the header or with ⌘K / Ctrl+K.

## One answer decides everything

`search_transcripts` and `search_meeting_days` (`20261226000001_search.sql`) are the only functions that search, called through `lib/supabase/queries/search.ts`. Results, titles, lists of meetings and the calendar's counts all start from `search_scope`, so they can't disagree.

The two are `SECURITY DEFINER` because row security keeps Postgres off the word index: under it the same search read every line. So **they check the account themselves**: every read starts from the caller's own completed transcripts, the words offered as spellings included. The helpers take the account as an argument, so nobody may call them. `search_text` alone is granted to `service_role`, because an index's function runs with the rights of whoever writes the row.

## How words match

- `core/search/query.ts` separates quotes and spaces, adds simple English endings and leaves out common words and single letters. It splits nothing else.
- A number from 0 to 9 is looked for as a digit and as a word, because engines write either. One digit is never taken as the start of a longer number, in names either.
- At most 12 terms are looked for, a word typed twice being one. The dialog says so when a search has more, and still shows what the first 12 find.
- `search_text` separates "Q3/Q4", "sign-off" and "kestrel.com", in lines and searches alike. The index stores its answers, so a migration that changes it must rebuild `segments_search_idx`, and `core/search/marks.ts` splits the same way.
- What a word means is settled over the whole account, so a filter never changes it: its own forms; else, for the last word still being typed, words starting with it; else, only when asked with `p_near`, the closest spellings. A phrase is never widened.
- Japanese has no spaces, so it is compared as plain text, without spellings.
- The answer's `terms` say what each term was taken to mean, and `markLine` marks from that, never from what was typed.
- Two or more terms are ranked by how close together they stand. One term isn't ranked: every line with it is as good, so the newest meeting comes first. Japanese counts as no term here, being outside the word index.
- Words are looked for only in a line's first 100,000 letters. Postgres can't index more than 1 MB of words, and would refuse to save the line. It also remembers a word's first 255 places in a line and none past its 16,383rd word, so a phrase standing only beyond those is missed. Lines are a few seconds long, so this is left as it is.
- Applying the index's migration to a live database blocks writes to `segments`. A delete caught waiting has already removed the files, so do it while nothing is being saved, transcribed or deleted.

## Filters

A key left out is no filter; an empty list matches nothing. People and organisations are one "said by" filter, about who spoke the line, not who was in the meeting. Lines of voices nobody has named are left out of it and counted; a speaker named in one transcript only has a name. Titles, lists and the calendar show no line, so there someone chosen must have at least one.

The reader's time zone is always needed: a transcript without a meeting date has the day it was added, where they are.

## The dialog

`components/Search/`, with its state in `lib/search/`. `SearchHost` mounts the first time search is opened and then stays, which is how the words, filters, chosen row and scroll position are still there. All of it, recent searches too, is in memory only: nothing typed goes to disk, an address or a log.

- **Rows are chosen by key, not place**, so the choice survives a list that changed. `lib/search/rows.ts` is the one place that decides what is listed.
- A transcript shows its best three lines, then ten more a click, in the order they were said. `opened` counts how many of the lines read are listed; a page read is a hundred.
- **Only `phase: 'ready'` answers what is asked now.** Until then the earlier results stay, dimmed, and nothing may open them. The same goes after a failure.
- It asks 200 ms after typing stops, and at once for a filter, Enter or search being opened. Spellings wait 500 ms. Nothing is asked while an input method is building a word.
- **Back finds it open again** on the page it was left from. That page's history entry is marked as the reader leaves (`lib/search/returnToSearch.ts`), and closing search there takes the mark off. It shows the latest search, filters untouched. Back or Forward to any other page closes it.
- Opened again, it reads as many pages as were loaded before it shows them.
- It is built from what the other dialogs use: the shared see-through background, Find and Replace's box, chosen row and highlight (`components/ui/found.ts`), its arrow buttons (`components/ui/step-arrows.tsx`) and its Clear (`components/ui/clear-button.tsx`), which takes off the words and every filter, the lists' filter chips, and the People page's headings and rows in the preview. The footer holds the actions.
- The preview of a transcript with matches lists them. Any other shows each speaker's share of the speaking, as the editor's Speakers panel does, and the first lines, read with `transcript_opening`, under row security, because an answer names the speakers only of the transcripts it lists.
- A click chooses a result, and a click on the chosen one opens it, as Enter does: there is no double-click to time, which a match picked in the preview would need for no visible reason.
- The box keeps the focus and points at the chosen row. Only totals are announced.
- A project page sets its project as the filter once per visit to the page.
- Popovers in it are `modal`, or the dialog's scroll lock would stop the wheel in their lists.
- Projects, people and organisations are matched by name in the browser (`core/search/names.ts`), and offered only while no filter is on, because no filter applies to them. Names are split into words as lines are, and 0 to 9 match as a digit or a word there whatever has been said.
- When filters leave nothing, it says what there is without them: the matches in what was said, or else that a title (`title_match`) or one of those names matches.
- The date filter is a draft until Apply. Ready-made ranges are kept by name, so "Last 7 days" moves on with the calendar.
- The editor's own shortcuts, and ⌘K, do nothing while another dialog is open (`lib/dialogOpen.ts`). The browser's own undo reaches the text field behind a dialog too, so the field refuses it then.
- What is being read belongs to one answer, known by its `terms` object. A fresh answer to the same search starts without any.
- A page is counted from what was read before. If a transcript is deleted elsewhere meanwhile, one can be missed until search is opened again.

## Opening a line

A line opens at `/editor/{transcript}?line={segment id}&t={start ms}` (`core/search/line-address.ts`), so it also works in a new tab, after a reload and as a link. The address never holds the words.

- `useOpenAtLine` waits until the list has its full height, because a scroll asked for before that can be lost: Virtuoso first draws a single row to measure it. In a tab opened behind this one it also waits to be looked at. Then it goes there once, at once, and moves the audio without playing it.
- If that line is gone, it goes to the one now spoken at that time. If there is none, the transcript opens at its top and says the line has moved.
- The words go to the editor in memory (`lib/search/openLine.ts`), claimed by the editor of that line as it opens, and handed over only once the reader really leaves: someone who stays to save has cancelled it. They are used once, while the line still reads as it was searched and nothing was typed in Find meanwhile. Find is then set to them and to that very match in one step (`selectAt`); typing them would wait and go to the first match. They must stand together, or have only common words between them. Otherwise, and in a new tab, the line lights up instead.
- Find set this way leaves the page following the audio, unlike a search typed there.
- In the transcript already open, the dialog asks the editor to go there. Nothing navigates, so the address keeps the line it was opened with.

## Speed

Measured through the API on made-up lines, in a small cloud container:

| | 20,000 lines (about 40 hours) | 150,000 (about 290 hours) |
| --- | --- | --- |
| Ordinary searches | under 50 ms | under 400 ms |
| Three misspelt words | 0.4–0.7 s | 2.7–3.1 s |

Spellings need every word the account has said, worked out on the spot, which is nearly all of that time. So the browser asks for them only once typing has stopped. If real accounts get this large, keep a stored list of words instead; it has to follow every edit and delete.
