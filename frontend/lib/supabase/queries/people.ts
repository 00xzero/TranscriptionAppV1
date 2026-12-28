import type {
    EditorPeopleContext,
    LocalSpeakerResult,
    MergePreview,
    NewSpeakerSegmentChange,
    Organisation,
    PeopleDirectory,
    Person,
    PersonAppearance,
    PersonCorrectionResult,
    PersonOrganisationResult,
    SegmentSpeakerChange,
} from '@/contracts/db'
import {
    EditorPeopleContextSchema,
    LocalSpeakerResultSchema,
    MergePreviewSchema,
    OrganisationSchema,
    PeopleDirectorySchema,
    PersonAppearancesSchema,
    PersonCorrectionResultSchema,
    PersonOrganisationResultSchema,
    PersonSchema,
    RemovePersonResultSchema,
} from '@/contracts/db'
import { requestArgs, callRpc, emptyIfNull, SegmentSpeakerChangesSchema, NewSpeakerSegmentChangesSchema } from './rpc'

// ============================================================================
// People (speaker identity)
// ============================================================================

/**
 * The editor picker's directory: every person the user owns, with each
 * person's appearances in transcripts other than this one.
 */
export async function fetchEditorPeopleContext(transcriptId: string): Promise<EditorPeopleContext> {
    return callRpc('editor_people_context', {
        p_transcript_id: transcriptId,
    }, EditorPeopleContextSchema)
}

/**
 * Rename a person everywhere. `expectedName` is the name last read.
 */
export async function renamePerson(
    personId: string,
    expectedName: string,
    name: string
): Promise<Person> {
    return callRpc('rename_person_guarded', {
        p_person_id: personId,
        p_expected_name: expectedName,
        p_name: name,
    }, PersonSchema)
}

/**
 * Name a detected speaker in this transcript only: the segments move to a new
 * speaker with the label, as one operation. The new speaker takes the id the
 * editor chose, so a resend finds the speaker it already made.
 */
export async function createLocalSpeaker(
    transcriptId: string,
    customLabel: string,
    changes: NewSpeakerSegmentChange[],
    speakerId: string
): Promise<LocalSpeakerResult> {
    return callRpc('create_local_speaker', {
        p_transcript_id: transcriptId,
        p_custom_label: customLabel,
        p_changes: requestArgs(NewSpeakerSegmentChangesSchema, changes),
        p_speaker_id: speakerId,
    }, LocalSpeakerResultSchema)
}

/**
 * Move segments to an existing or new person, as one operation. The database
 * reuses the person's speaker in this transcript or creates one. A new person
 * takes the id the editor chose, so a resend finds the person it already made.
 */
export async function correctSegmentsToPerson(
    transcriptId: string,
    changes: NewSpeakerSegmentChange[],
    target: { personId: string } | { newPersonName: string; newPersonId: string }
): Promise<PersonCorrectionResult> {
    return callRpc('correct_segments_to_person', {
        p_transcript_id: transcriptId,
        p_changes: requestArgs(NewSpeakerSegmentChangesSchema, changes),
        p_person_id: 'personId' in target ? target.personId : null,
        p_new_person_name: 'newPersonName' in target ? target.newPersonName : null,
        p_new_person_id: 'newPersonId' in target ? target.newPersonId : null,
    }, PersonCorrectionResultSchema)
}

/**
 * Undo a correction that created a person: move the segments back and delete
 * the person. The database refuses unless the person still has the name and
 * colour it was created with, no organisation, and is not hidden.
 */
export async function undoCreatedPerson(args: {
    transcriptId: string
    speakerId: string
    person: Pick<Person, 'id' | 'name' | 'preferred_color'>
    changes: SegmentSpeakerChange[]
}): Promise<void> {
    await callRpc('undo_created_person_action', {
        p_transcript_id: args.transcriptId,
        p_person_id: args.person.id,
        p_expected_name: args.person.name,
        p_expected_color: args.person.preferred_color,
        p_speaker_id: args.speakerId,
        p_changes: requestArgs(SegmentSpeakerChangesSchema, args.changes),
    })
}

/**
 * Redo a correction that created a person: the person comes back under the
 * same id, name and colour, and relinks the speaker its undo left silent.
 */
export async function restoreCreatedPerson(args: {
    transcriptId: string
    person: Pick<Person, 'id' | 'name' | 'preferred_color'>
    speakerId: string
    changes: NewSpeakerSegmentChange[]
}): Promise<PersonCorrectionResult> {
    return callRpc('restore_created_person', {
        p_transcript_id: args.transcriptId,
        p_person_id: args.person.id,
        p_name: args.person.name,
        p_preferred_color: args.person.preferred_color,
        p_speaker_id: args.speakerId,
        p_changes: requestArgs(NewSpeakerSegmentChangesSchema, args.changes),
    }, PersonCorrectionResultSchema)
}

// ============================================================================
// People directory
// ============================================================================

/**
 * Every person the user owns, with their organisation, appearance count and
 * last seen dates, and every organisation with its number of people.
 */
export async function fetchPeopleDirectory(): Promise<PeopleDirectory> {
    return callRpc('people_directory', PeopleDirectorySchema)
}

/**
 * The transcripts a person appears in, newest first.
 */
export async function fetchPersonAppearances(personId: string): Promise<PersonAppearance[]> {
    return callRpc('list_person_appearances', {
        p_person_id: personId,
    }, emptyIfNull(PersonAppearancesSchema))
}

/**
 * What merging `personIds` into the survivor would move. `personIds` keeps the
 * order the user picked them in.
 */
export async function fetchMergePreview(survivorId: string, personIds: string[]): Promise<MergePreview> {
    return callRpc('merge_people_preview', {
        p_survivor_id: survivorId,
        p_person_ids: personIds,
    }, MergePreviewSchema)
}

/**
 * Create a person from the directory. Duplicate names are allowed, so the
 * caller picks the id: sending the same one again after a lost answer returns
 * the person already made.
 */
export async function createPerson(name: string, id: string): Promise<Person> {
    return callRpc('create_person', { p_name: name, p_person_id: id }, PersonSchema)
}

/**
 * Set, change or clear a person's organisation. A new name reuses an
 * organisation already called that, ignoring case. `expectedOrganisationId`
 * is the value last read.
 */
export async function setPersonOrganisation(
    personId: string,
    expectedOrganisationId: string | null,
    target: { organisationId: string } | { newOrganisationName: string } | null
): Promise<PersonOrganisationResult> {
    return callRpc('set_person_organisation', {
        p_person_id: personId,
        p_expected_organisation_id: expectedOrganisationId,
        p_organisation_id: target && 'organisationId' in target ? target.organisationId : null,
        p_new_organisation_name: target && 'newOrganisationName' in target ? target.newOrganisationName : null,
    }, PersonOrganisationResultSchema)
}

/**
 * Change a person's preferred colour to another palette colour.
 */
export async function setPersonColor(personId: string, expectedColor: string, color: string): Promise<Person> {
    return callRpc('set_person_color', {
        p_person_id: personId,
        p_expected_color: expectedColor,
        p_color: color,
    }, PersonSchema)
}

/**
 * Hide or unhide a person. Hiding only affects suggestions and the list.
 */
export async function setPersonHidden(personId: string, hidden: boolean): Promise<Person> {
    return callRpc('set_person_hidden', {
        p_person_id: personId,
        p_hidden: hidden,
    }, PersonSchema)
}

/**
 * Delete a person who appears in no transcript. The database refuses (SP002)
 * while any transcript still shows them.
 */
export async function deletePerson(personId: string): Promise<void> {
    await callRpc('delete_person', { p_person_id: personId })
}

/**
 * Send every segment showing the person in one transcript back to what
 * the engine gave it. Returns the changes made, for Undo.
 */
export async function removePersonFromTranscript(
    personId: string,
    transcriptId: string
): Promise<SegmentSpeakerChange[]> {
    return callRpc('remove_person_from_transcript', {
        p_person_id: personId,
        p_transcript_id: transcriptId,
    }, RemovePersonResultSchema)
}

/**
 * Fold people into a survivor, in one transaction. `personIds` keeps the order
 * the user picked them in: a survivor without an organisation takes the first
 * one among them.
 */
export async function mergePeople(survivorId: string, personIds: string[], preview: MergePreview): Promise<Person> {
    return callRpc('merge_people', {
        p_survivor_id: survivorId,
        p_person_ids: personIds,
        p_expected_preview: MergePreviewSchema.parse(preview),
    }, PersonSchema)
}

/**
 * Rename an organisation everywhere. `expectedName` is the name last read.
 */
export async function renameOrganisation(
    organisationId: string,
    expectedName: string,
    name: string
): Promise<Organisation> {
    return callRpc('rename_organisation', {
        p_organisation_id: organisationId,
        p_expected_name: expectedName,
        p_name: name,
    }, OrganisationSchema)
}

/**
 * Delete an organisation. Its people lose it; no person is deleted.
 */
export async function deleteOrganisation(organisationId: string): Promise<void> {
    await callRpc('delete_organisation', { p_organisation_id: organisationId })
}
