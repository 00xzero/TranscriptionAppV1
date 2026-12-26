# Recall search

Search across everything said in a person's finished transcripts. The database half is built; the dialog that uses it is not yet.

## One answer decides everything

`search_transcripts` and `search_meeting_days` (`20261226000001_search.sql`) are the only functions the browser calls, through `lib/supabase/queries/search.ts`. Results, titles, lists of meetings and the calendar's counts all start from `search_scope`, so they can't disagree.

They are `SECURITY DEFINER` because row security keeps Postgres off the word index: under it the same search read every line. So **they check the account themselves**: every read starts from the caller's own completed transcripts, the words offered as spellings included. The helpers take the account as an argument, so nobody may call them. `search_text` alone is granted to `service_role`, because an index's function runs with the rights of whoever writes the row.

## How words match

- `core/search/query.ts` separates quotes and spaces, adds simple English endings and leaves out common words. It splits nothing else.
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

## Speed

Measured through the API on made-up lines, in a small cloud container:

| | 20,000 lines (about 40 hours) | 150,000 (about 290 hours) |
| --- | --- | --- |
| Ordinary searches | under 50 ms | under 400 ms |
| Three misspelt words | 0.4–0.7 s | 2.7–3.1 s |

Spellings need every word the account has said, worked out on the spot, which is nearly all of that time. So the browser asks for them only once typing has stopped. If real accounts get this large, keep a stored list of words instead; it has to follow every edit and delete.
