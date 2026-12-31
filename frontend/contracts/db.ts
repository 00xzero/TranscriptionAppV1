/**
 * Zod schemas for the database rows the app reads: the runtime check on what
 * comes back. The schema itself lives in infra/supabase/migrations/; the row
 * schemas' columns are held to the generated infra/supabase/database.types.ts
 * by __tests__/contracts/dbRowSchemas.test.ts.
 */

import { z } from 'zod'
import { ProjectNameSchema, UuidSchema } from './primitives'
import { TranscriptionEngineSchema, TranscriptionLanguageSchema, TranscriptionModelSchema } from './transcription-options'

// Status enums — canonical, imported by state-machine.ts and transition.ts
export const JobStatusSchema = z.enum(['queued', 'processing', 'completed', 'error'])
export const TranscriptStatusSchema = z.enum(['created', 'queued', 'processing', 'completed', 'error'])
export const WaveformStatusSchema = z.enum(['pending', 'processing', 'ready', 'error', 'skipped'])

export const CaptureSourceSchema = z.enum(['recording', 'file'])
export type CaptureSource = z.infer<typeof CaptureSourceSchema>

// === Load-bearing schemas (used at validation boundaries) ===

export const TranscriptSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  project_id: UuidSchema.nullable(),
  title: z.string().nullable(),
  status: TranscriptStatusSchema,
  source_object_key: z.string().nullable(),
  // Recorded in the app or chosen as a file; null before this was kept.
  capture_source: CaptureSourceSchema.nullable(),
  upload_intent_id: z.string().nullable(),
  // How the transcript was made (contracts/transcription-options.ts). Filler
  // words are null on transcripts completed before they were recorded.
  engine: TranscriptionEngineSchema,
  // The model chosen; null for the engine's main one.
  model: TranscriptionModelSchema.nullable(),
  // The model that really made it, when the engine says (written by the
  // pipeline); null for engines that don't, and until it is done.
  engine_model: z.string().nullable(),
  language: TranscriptionLanguageSchema,
  detect_speakers: z.boolean(),
  keep_filler_words: z.boolean().nullable(),
  mask_profanity: z.boolean(),
  // Words the engine should listen for, as the create route accepted them.
  key_terms: z.array(z.string()),
  duration_seconds: z.number().nullable(),
  // YYYY-MM-DD. Null means the day it was added (core/transcripts/meeting-date.ts).
  meeting_date: z.string().nullable(),
  waveform_object_key: z.string().nullable(),
  waveform_status: WaveformStatusSchema,
  waveform_points_per_second: z.number().nullable(),
  waveform_version: z.number().int().nullable(),
  // How often a failed waveform was asked for again (retry-waveforms).
  waveform_retries: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
})

/** The app-wide transcript index keeps only the fields list surfaces read. */
export const TranscriptSummarySchema = TranscriptSchema.pick({
  id: true,
  project_id: true,
  title: true,
  status: true,
  source_object_key: true,
  duration_seconds: true,
  meeting_date: true,
  created_at: true,
  updated_at: true,
})

export const ProjectSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  parent_id: UuidSchema.nullable(),
  // Plain string on read: TEXT_LIMITS apply to writes only (see contracts/limits.ts).
  name: z.string(),
  deleting_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
})

export const JobSchema = z.object({
  id: UuidSchema,
  transcript_id: UuidSchema,
  engine_request_id: z.string().nullable(),
  // The id the engine's callback names if the job fails, when it isn't the one above.
  engine_failure_id: z.string().nullable(),
  idempotency_key: z.string().nullable(),
  status: JobStatusSchema,
  // The engine's result file in the transcription-results bucket.
  result_object_key: z.string().nullable(),
  error_message: z.string().nullable(),
  error_type: z.string().nullable(),
  error_detail: z.string().nullable(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  updated_at: z.string(),
})

// A transcript speaker: one local voice in one transcript. It displays its
// custom_label, or `Speaker {ordinal}` without one; core/speakers/labels.ts is
// the only place that turns these fields into a label.
export const SpeakerSchema = z.object({
  id: UuidSchema,
  transcript_id: UuidSchema,
  user_id: UuidSchema,
  ordinal: z.number().int().nonnegative(),
  custom_label: z.string().nullable(),
  diarization_index: z.number().int().nonnegative().nullable(),
  person_id: UuidSchema.nullable(),
  created_at: z.string(),
  updated_at: z.string(),
})

export const OrganisationSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  name: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})

export const PersonSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  name: z.string(),
  organisation_id: UuidSchema.nullable(),
  preferred_color: z.string(),
  hidden: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
})

// A person as the editor's picker sees them (editor_people_context). The
// figures describe appearances in OTHER transcripts: the editor works out who
// is in the open transcript from its own speaker state.
export const EditorPersonSchema = PersonSchema.extend({
  organisation_name: z.string().nullable(),
  other_transcript_count: z.number().int().nonnegative(),
  last_other_title: z.string().nullable(),
  last_other_seen_at: z.string().nullable(),
  // Appears in another transcript of the open transcript's project.
  in_project: z.boolean(),
})

// A person as the People directory lists them (people_directory). An
// appearance is a transcript where one of their linked speakers has segments.
// The two dates say when they were last seen, read only through lastSeenDay
// (core/people/directory.ts): the newest meeting_date among their transcripts,
// and the newest created_at among those without one. Both null while
// transcript_count isn't 0 means the day isn't known until the next read.
export const DirectoryPersonSchema = PersonSchema.extend({
  organisation_name: z.string().nullable(),
  transcript_count: z.number().int().nonnegative(),
  last_meeting_date: z.string().nullable(),
  last_undated_at: z.string().nullable(),
})

export const DirectoryOrganisationSchema = OrganisationSchema.extend({
  person_count: z.number().int().nonnegative(),
})

// Speaking time is the summed length of segments: the person's in talk_ms,
// everyone's in transcript_talk_ms, so the page can show their share.
export const PersonAppearanceSchema = z.object({
  transcript_id: UuidSchema,
  title: z.string().nullable(),
  project_id: UuidSchema.nullable(),
  meeting_date: z.string().nullable(),
  created_at: z.string(),
  talk_ms: z.number().int().nonnegative(),
  transcript_talk_ms: z.number().int().nonnegative(),
})

// === Secondary schemas (type derivation only — not used for runtime validation) ===
export const WordSchema = z.object({
  id: UuidSchema,
  segment_id: UuidSchema,
  user_id: UuidSchema,
  start_ms: z.number().int(),
  end_ms: z.number().int(),
  text: z.string(),
  punctuated_text: z.string().nullable(),
  order_index: z.number().int(),
})

export const SegmentSchema = z.object({
  id: UuidSchema,
  transcript_id: UuidSchema,
  user_id: UuidSchema,
  speaker_id: UuidSchema.nullable(),
  /** The engine's speaker number, fixed at save; Remove returns the segment to its detected speaker. */
  diarization_index: z.number().int().nonnegative().nullable(),
  start_ms: z.number().int(),
  end_ms: z.number().int(),
  text: z.string(),
  is_edited: z.boolean(),
  is_filler: z.boolean(),
  algo_version: z.string(),
  /** Counts shape changes (split, rejoin); every write names the revision it was made against. */
  revision: z.number().int().nonnegative(),
  created_at: z.string(),
  updated_at: z.string(),
})

// Insert/update schemas (DB mutations)
export const ProjectInsertSchema = z.object({
  id: UuidSchema.optional(),
  user_id: UuidSchema,
  parent_id: UuidSchema.nullable(),
  name: ProjectNameSchema,
})

export const ProjectUpdateSchema = z.object({
  name: ProjectNameSchema,
})

// Server-only update schema for waveform fields. Must NOT be used by browser-facing
// code paths — these fields are populated by the Inngest worker via the admin client.
// The browser's role can't write them: the database refuses it.
export const TranscriptWaveformInternalUpdateSchema = z.object({
  waveform_object_key: z.string().nullable().optional(),
  waveform_status: WaveformStatusSchema.optional(),
  waveform_points_per_second: z.number().nullable().optional(),
  waveform_version: z.number().int().nullable().optional(),
})

// Only text is directly writable; a segment's speaker changes through the
// guarded speaker functions below, and its shape through the split functions.
export const SegmentUpdateSchema = z.object({
  text: z.string().optional(),
  is_edited: z.boolean().optional(),
})

// === RPC: segment split ===
// Each call names the revision it was made against; the database refuses a
// mismatch (SP002). A replay of a completed call returns its result. See
// public.split_segment and public.rejoin_segments.

// split_segment returns the segment and its new second half, in display order.
export const SplitSegmentResultSchema = z.array(SegmentSchema).length(2)

// One edit of a set_segment_texts_guarded call: the text to write, and the
// revision and text it replaces.
export const SegmentTextEditSchema = z.object({
  segment_id: UuidSchema,
  expected_revision: z.number().int().nonnegative(),
  expected_text: z.string(),
  text: z.string(),
})
export type SegmentTextEdit = z.infer<typeof SegmentTextEditSchema>

// === RPC: guarded speaker writes ===
// Each call carries the values it expects to replace; the database refuses a
// write whose expectation no longer holds (SQLSTATE SP002).

// One segment of a reassign_segments call. speaker_id null means Unknown.
// expected_revision is the segment's shape the change was chosen against: a
// split or rejoin since refuses it, like a changed speaker.
export const SegmentSpeakerChangeSchema = z.object({
  segment_id: UuidSchema,
  expected_speaker_id: UuidSchema.nullable(),
  expected_revision: z.number().int().nonnegative(),
  speaker_id: UuidSchema.nullable(),
})

// One segment of a correct_segments_to_person call. The database chooses or
// creates the target speaker, so a change names only the expected one.
export const NewSpeakerSegmentChangeSchema = SegmentSpeakerChangeSchema.omit({ speaker_id: true })

export const SegmentSpeakerAssignmentSchema = z.object({
  segment_id: UuidSchema,
  speaker_id: UuidSchema.nullable(),
})

// RETURNS TABLE, so PostgREST hands back an array of rows.
export const ReassignSegmentsResultSchema = z.array(SegmentSpeakerAssignmentSchema)

// === RPC: people in the editor ===

export const EditorPeopleContextSchema = z.object({
  people: z.array(EditorPersonSchema),
})

export const PersonCorrectionResultSchema = z.object({
  speaker: SpeakerSchema,
  person: PersonSchema,
  assignments: z.array(SegmentSpeakerAssignmentSchema),
})

export const LocalSpeakerResultSchema = PersonCorrectionResultSchema.omit({ person: true })

// === RPC: the People directory ===

export const PeopleDirectorySchema = z.object({
  people: z.array(DirectoryPersonSchema),
  organisations: z.array(DirectoryOrganisationSchema),
})

export const PersonAppearancesSchema = z.array(PersonAppearanceSchema)

export const PersonOrganisationResultSchema = z.object({
  person: PersonSchema,
  organisation: OrganisationSchema.nullable(),
})

// The changes Remove from this transcript made; swapping each expectation and
// target undoes them through reassign_segments.
export const RemovePersonResultSchema = z.array(SegmentSpeakerChangeSchema)

// One local voice a merge would move: a linked transcript speaker with
// segments, and their summed length in talk_ms. It has its own label only if
// it was given one; detected_ordinals holds the ordinals of the detected
// speakers its segments came from (null for Unknown), which is how a voice
// without a label is described.
export const MergePreviewVoiceSchema = z.object({
  speaker_id: UuidSchema,
  custom_label: z.string().nullable(),
  talk_ms: z.number().int().nonnegative(),
  detected_ordinals: z.array(z.number().int().nonnegative().nullable()),
}).strict()

export const MergePreviewPersonSchema = z.object({
  person_id: UuidSchema,
  name: z.string(),
  preferred_color: z.string(),
  organisation_id: UuidSchema.nullable(),
  organisation_name: z.string().nullable(),
}).strict()

// This snapshot is sent back for an exact database comparison. Reject new
// fields at every level instead of silently stripping them from the preview.
export const MergePreviewSchema = z.object({
  survivor: MergePreviewPersonSchema,
  // Transcripts the survivor already appears in, where the two will show as one.
  survivor_transcript_ids: z.array(UuidSchema),
  // In the order the people were given.
  people: z.array(MergePreviewPersonSchema.extend({
    transcripts: z.array(z.object({
      transcript_id: UuidSchema,
      title: z.string().nullable(),
      created_at: z.string(),
      voices: z.array(MergePreviewVoiceSchema),
    }).strict()),
  }).strict()),
}).strict()

// === RPC: save_transcript_segments ===
// The webhook handler builds the full transcript in TypeScript (segment-builder) and
// hands it to a single Postgres function that atomically replaces all segments + words
// + speaker upserts for the transcript.

// Only what the function stores: parsing drops the other fields buildRpcPayload
// carries, which would nearly double a long transcript's request.
const SaveTranscriptSegmentsWordSchema = z.object({
  start_ms: z.number().int().nonnegative(),
  end_ms: z.number().int().nonnegative(),
  text: z.string(),
  order_index: z.number().int().nonnegative(),
  punctuated_text: z.string(),
})

const SaveTranscriptSegmentsSegmentSchema = z.object({
  id: UuidSchema,
  speaker_num: z.number().int().nullable(),
  start_ms: z.number().int().nonnegative(),
  end_ms: z.number().int().nonnegative(),
  text: z.string(),
  is_filler: z.boolean(),
  algo_version: z.string(),
  words: z.array(SaveTranscriptSegmentsWordSchema),
})

// num is the engine's speaker number; the RPC keys transcript speakers on it.
const SaveTranscriptSegmentsSpeakerSchema = z.object({
  num: z.number().int().nonnegative(),
})

export const SaveTranscriptSegmentsPayloadSchema = z.object({
  speakers: z.array(SaveTranscriptSegmentsSpeakerSchema),
  segments: z.array(SaveTranscriptSegmentsSegmentSchema),
})

export const SaveTranscriptSegmentsResultSchema = z.object({
  segment_count: z.number().int().nonnegative(),
  word_count: z.number().int().nonnegative(),
  duration_ms: z.number().int().nonnegative(),
})

// project_speaker_summaries RPC. Row columns stay snake_case like every other
// row shape here; the preview entries are camelCase because they are a synthetic
// view-model consumed straight by SpeakerAvatarGroup with no mapping layer.

// A linked person, once per project scope however many transcripts carry them.
export const ProjectPersonPreviewSchema = z.object({
  kind: z.literal('person'),
  id: UuidSchema,
  name: z.string(),
  color: z.string(),
  organisationName: z.string().nullable(),
})

// One of a transcript's identities with segments, as the label resolver needs it.
export const ProjectVoicePeerSchema = z.object({
  id: UuidSchema,
  ordinal: z.number().int().nonnegative(),
  customLabel: z.string().nullable(),
  personId: UuidSchema.nullable(),
  personName: z.string().nullable(),
  organisationName: z.string().nullable(),
})

// An unlinked transcript speaker. `peers` lists its transcript's speakers with
// segments in order of first appearance, itself included, so the client can
// label it exactly as the editor does (`Paul (2)`).
export const ProjectVoicePreviewSchema = z.object({
  kind: z.literal('voice'),
  id: UuidSchema,
  transcriptId: UuidSchema,
  transcriptTitle: z.string().nullable(),
  peers: z.array(ProjectVoicePeerSchema),
})

export const ProjectSpeakerPreviewSchema = z.discriminatedUnion('kind', [
  ProjectPersonPreviewSchema,
  ProjectVoicePreviewSchema,
])

export const ProjectSpeakerSummarySchema = z.object({
  project_id: UuidSchema,
  speaker_count: z.number().int().nonnegative(),
  preview: z.array(ProjectSpeakerPreviewSchema),
})

// RETURNS TABLE means PostgREST hands back an array of rows even for one id.
export const ProjectSpeakerSummariesResultSchema = z.array(ProjectSpeakerSummarySchema)

// move_transcripts RPC: every id asked for is in exactly one list. An Undo is
// built only from `moved`; only `missing` ones are gone.
export const MoveTranscriptsResultSchema = z.object({
  moved: z.array(z.object({ id: UuidSchema, from_project_id: UuidSchema.nullable() })),
  already_there: z.array(UuidSchema),
  missing: z.array(UuidSchema),
})

// return_transcripts_to_project RPC: `returned` are in the project now, whether
// this call or an earlier one moved them.
export const ReturnTranscriptsResultSchema = z.object({
  returned: z.array(UuidSchema),
  elsewhere: z.array(UuidSchema),
  missing: z.array(UuidSchema),
})

// project_people RPC: the project page's people dialog, over the whole branch.
export const ProjectPersonSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  preferred_color: z.string(),
  organisation_name: z.string().nullable(),
  hidden: z.boolean(),
  transcript_count: z.number().int().positive(),
  talk_ms: z.number().int().nonnegative(),
  last_seen_at: z.string(),
})

// A transcript with unlinked voices. `voice_ids` are those voices and `peers`
// every identity with segments, both in order of first appearance.
export const ProjectVoicesSchema = z.object({
  transcript_id: UuidSchema,
  title: z.string().nullable(),
  project_id: UuidSchema,
  created_at: z.string(),
  voice_ids: z.array(UuidSchema).min(1),
  peers: z.array(ProjectVoicePeerSchema),
})

export const ProjectPeopleSchema = z.object({
  people: z.array(ProjectPersonSchema),
  voices: z.array(ProjectVoicesSchema),
})

// === Tags ===

export const TagSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  // Plain string on read: TEXT_LIMITS apply to writes only (see contracts/limits.ts).
  name: z.string(),
  color: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})

// One tag on one transcript.
export const TranscriptTagSchema = z.object({
  transcript_id: UuidSchema,
  tag_id: UuidSchema,
})

// tags_snapshot: every tag, in a fixed order, with the transcripts carrying it.
export const TagsSnapshotResultSchema = z.array(z.object({
  tag: TagSchema,
  transcript_ids: z.array(UuidSchema),
}))

// create_transcript_tag: own = a tag already had the requested id (a resend, or
// the redo of a kept tag); adopted = another tag already had the name; created = new.
export const CreateTranscriptTagResultSchema = z.object({
  tag: TagSchema,
  outcome: z.enum(['own', 'adopted', 'created']),
})

// undo_created_tag: gone = nothing to do; kept = another transcript uses it, so
// it only came off this one; deleted = the tag is deleted.
export const UndoCreatedTagResultSchema = z.enum(['deleted', 'kept', 'gone'])

// merge_tags: merged is false when the merged-away tag was already gone.
export const MergeTagsResultSchema = z.object({
  tag: TagSchema,
  merged: z.boolean(),
})

// Type exports
export type JobStatus = z.infer<typeof JobStatusSchema>
export type TranscriptStatus = z.infer<typeof TranscriptStatusSchema>
export type WaveformStatus = z.infer<typeof WaveformStatusSchema>
export type Transcript = z.infer<typeof TranscriptSchema>
export type TranscriptSummary = z.infer<typeof TranscriptSummarySchema>
export type Project = z.infer<typeof ProjectSchema>
export type Job = z.infer<typeof JobSchema>
export type Speaker = z.infer<typeof SpeakerSchema>
export type Person = z.infer<typeof PersonSchema>
export type Organisation = z.infer<typeof OrganisationSchema>
export type EditorPerson = z.infer<typeof EditorPersonSchema>
export type EditorPeopleContext = z.infer<typeof EditorPeopleContextSchema>
export type PersonCorrectionResult = z.infer<typeof PersonCorrectionResultSchema>
export type LocalSpeakerResult = z.infer<typeof LocalSpeakerResultSchema>
export type Word = z.infer<typeof WordSchema>
export type Segment = z.infer<typeof SegmentSchema>
export type ProjectInsert = z.infer<typeof ProjectInsertSchema>
export type ProjectUpdate = z.infer<typeof ProjectUpdateSchema>
export type TranscriptWaveformInternalUpdate = z.infer<typeof TranscriptWaveformInternalUpdateSchema>
export type SegmentUpdate = z.infer<typeof SegmentUpdateSchema>
export type SegmentSpeakerChange = z.infer<typeof SegmentSpeakerChangeSchema>
export type NewSpeakerSegmentChange = z.infer<typeof NewSpeakerSegmentChangeSchema>
export type SegmentSpeakerAssignment = z.infer<typeof SegmentSpeakerAssignmentSchema>
export type SaveTranscriptSegmentsPayload = z.infer<typeof SaveTranscriptSegmentsPayloadSchema>
export type SaveTranscriptSegmentsResult = z.infer<typeof SaveTranscriptSegmentsResultSchema>
export type ProjectSpeakerPreview = z.infer<typeof ProjectSpeakerPreviewSchema>
export type ProjectVoicePreview = z.infer<typeof ProjectVoicePreviewSchema>
export type DirectoryPerson = z.infer<typeof DirectoryPersonSchema>
export type DirectoryOrganisation = z.infer<typeof DirectoryOrganisationSchema>
export type PeopleDirectory = z.infer<typeof PeopleDirectorySchema>
export type PersonAppearance = z.infer<typeof PersonAppearanceSchema>
export type PersonOrganisationResult = z.infer<typeof PersonOrganisationResultSchema>
export type MergePreview = z.infer<typeof MergePreviewSchema>
export type MergePreviewVoice = z.infer<typeof MergePreviewVoiceSchema>
export type ProjectSpeakerSummary = z.infer<typeof ProjectSpeakerSummarySchema>
export type MoveTranscriptsResult = z.infer<typeof MoveTranscriptsResultSchema>
export type ReturnTranscriptsResult = z.infer<typeof ReturnTranscriptsResultSchema>
export type ProjectVoicePeer = z.infer<typeof ProjectVoicePeerSchema>
export type ProjectPerson = z.infer<typeof ProjectPersonSchema>
export type ProjectVoices = z.infer<typeof ProjectVoicesSchema>
export type ProjectPeople = z.infer<typeof ProjectPeopleSchema>
export type Tag = z.infer<typeof TagSchema>
export type TranscriptTag = z.infer<typeof TranscriptTagSchema>
export type CreateTranscriptTagResult = z.infer<typeof CreateTranscriptTagResultSchema>
export type UndoCreatedTagResult = z.infer<typeof UndoCreatedTagResultSchema>
export type MergeTagsResult = z.infer<typeof MergeTagsResultSchema>

// Json — recursive union, no Zod schema needed (no validation boundary)
export type Json =
    | string
    | number
    | boolean
    | null
    | { [key: string]: Json | undefined }
    | Json[]
