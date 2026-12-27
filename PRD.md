# Product Requirements Document (PRD)

## Product: Lightweight Transcription Web App

What the product does, who it is for and what comes next. How it is built is in [`AGENTS.md`](AGENTS.md) and [`.docs/how-it-works/`](.docs/how-it-works/).

---

## 1. Overview

A web application that turns audio and video into timestamped transcripts. People upload a file or record in the browser, choose one of five transcription engines (Deepgram, Soniox, AssemblyAI, ElevenLabs or, for uploads only, Speechmatics), then correct the transcript, organise it and export it.

### One-liner

A privacy-focused transcription tool with a choice of engines, speaker detection, editing, and fast exports.

---

## 2. Goals and Non-Goals

### Goals

- Multi-user support, with each person's data kept separate from everyone else's.
- Accurate transcription with speaker-aware output.
- Fast edit loop for transcript cleanup (inline editing + bulk find/replace).
- Export-ready outputs (DOCX, VTT, TXT and Markdown) for publishing and downstream workflows.
- Reliable transcription with clear statuses, where starting twice never makes two transcriptions.

### Non-Goals (v1)

- Real-time collaborative editing.
- Billing/subscription/paywall features.
- Self-hosted model fallback (for example Whisper).
- Advanced document workflows (templating, approvals, redlining).

---

## 3. Primary User Stories

- As a researcher, I can upload interviews and receive speaker-labeled transcripts quickly.
- As a video editor, I can export VTT captions that align to media timing.
- As a consultant, I can provide key terms so domain vocabulary is recognized correctly.
- As an analyst, I can find and replace repeated errors across a long transcript in seconds.

---

## 4. Key Features

### 4.1 Capture and Upload

- Upload by drag and drop or file picker.
- Supported formats: `mp3`, `wav`, `m4a`, `aac`, `flac`, `mp4`, `mov`, `webm`, `ogg`, `avi`.
- A configurable upload size limit: 50 MB unless set otherwise, and at most 500 MB or the Supabase project's own limit, if lower.
- Record in the browser. A recording carries on while the person moves around the app, and audio left on the device by a crash or reload can be recovered.
- At capture time the person can set a title, key terms and a project, and choose the engine, the language (or several in one recording) and whether to detect speakers. Where the engine and language allow it, they can also keep or drop "um" and "uh", and mask swear words.

### 4.2 Transcription

- Each transcript is made by the engine chosen for it, which can't be changed afterwards.
- Transcription runs in the background, and its status updates by itself, without a refresh (how: [live updates](.docs/how-it-works/live-updates-and-lists.md)).
- The transcript list shows whether each one is waiting, in progress, completed or failed. A failure says why in plain words and can be started again.
- Starting the same transcription twice makes only one.
- A transcription that never finishes is marked as failed rather than left in progress.
- A limit on how often one person can start transcriptions, which can be switched on.

### 4.3 Speaker Handling

- When speaker detection is on, speakers are detected and labelled in the editor.
- The person can rename a speaker, create one, give a segment to a different speaker, or remove the speaker from a segment.
- A speaker can be linked to a person, so the same person is recognised by name across transcripts.

### 4.4 Transcript Editing

- Inline editing that saves by itself.
- Word-level timing: the word being played is highlighted, and clicking a word jumps to it.
- Splitting a segment at the cursor.
- Undo and redo across text, replacements, splits, speakers and the title.
- Bulk Find/Replace supports:
  - case-sensitive matching
  - whole-word matching
  - replace one and replace all
  - match navigation and highlighted context snippets
- "Sync to audio" affordance helps recover follow mode after user scroll.

Planned:
- Merging two segments. Today only undoing a split joins them again.
- Regex-based find/replace.

### 4.5 Export

- DOCX, VTT, TXT and Markdown.
- Export filename format: `{title}_{FORMAT}_{YYYY-MM-DD}.ext`.
- Several transcripts at once, in one ZIP when there is more than one file. Any that can't be exported are named, and those that failed can be tried again.
- DOCX includes transcript metadata (date and duration when available).

Planned:
- PDF.

### 4.6 Organising

- Projects, which can sit inside one another, hold transcripts. The rest are Unfiled.
- People, with their organisations, list the transcripts each person speaks in.
- Tags on transcripts.
- Transcripts, projects and people are tables that can be sorted and searched. Transcripts can also be filtered by tag, project, status and date, and their columns chosen.
- Several transcripts can be ticked, then moved (with Undo), exported or deleted. Deleting is permanent, runs in the background and can be stopped.

---

## 5. User Experience and App Surfaces

### Main Surfaces

1. Sign-in (`/auth`): our own page for email and password sign-in and sign-up, plus Google and Microsoft.
2. Library (`/`): recent projects and transcripts, with their status.
3. All Transcripts (`/transcripts`): every transcript, to search, filter, start, move, export or delete.
4. People (`/people`): the directory of people and organisations.
5. Projects (`/projects`): each project's transcripts and people. The sidebar has the project tree.
6. Unfiled (`/unfiled`): the transcripts in no project.
7. Recording (`/recording/new`): the recording in progress.
8. Editor (`/editor/[id]`): waveform, transcript editing, speaker tools, find/replace, export.

### Keyboard Shortcuts

Implemented:
- `Space`: play/pause
- `J` / `L`: seek -2s / +2s
- `,` / `.`: seek -0.25s / +0.25s
- `Cmd/Ctrl + F`: open Find/Replace
- `Cmd/Ctrl + E`: open Export modal
- `Cmd/Ctrl + Z`: undo
- `Cmd/Ctrl + Shift + Z` or `Cmd/Ctrl + Y`: redo
- `Enter` while editing a segment: split it at the cursor
- Click segment/word: seek to timestamp

Planned:
- `Cmd/Ctrl + H`: explicit replace shortcut
- `Cmd/Ctrl + S`: explicit save shortcut

---

## 6. Performance and Reliability Targets

- 60-minute media should usually complete transcription in minutes, not tens of minutes.
- Bulk replace and transcript scrolling stay fast enough for interactive use on long transcripts (1 hour and more).
- Known limitation: Deepgram transcriptions of multi-hour recordings can fail, because the result can be larger than the host accepts (issue #176).

---

## 7. Security and Privacy

- Each person can reach only their own transcripts, files, projects, people and tags.
- Every page of the workspace needs a signed-in account.
- Media is private, and opened only through links that expire.
- Data travels over HTTPS in deployed environments.

Open operational policy item:
- Media retention automation is not finalized in code as a hard-enforced policy.

---

## 8. Still Planned

- Post-transcription watchlist correction pass.
- Merging two segments.
- Regex-enabled replace.
- PDF export.
- Explicit replace and save shortcuts.
- Explicit automated retention workflow and policy enforcement.

---

## 9. Stretch Features (Future)

- AI-generated summaries.
- Named entity highlighting.
- Live transcription mode.
- Additional export targets (for example JSON and subtitle variants).

---

## 10. Open Questions

- What retention window should be enforced by automation in production, and where should deletion jobs run?
- How should results from multi-hour Deepgram recordings be received: should they move to a runtime with a higher body limit (issue #176)?
