import type {
    Tag,
    TranscriptTag,
    CreateTranscriptTagResult,
    UndoCreatedTagResult,
    MergeTagsResult,
} from '@/contracts/db'
import {
    TagSchema,
    TagsSnapshotResultSchema,
    CreateTranscriptTagResultSchema,
    UndoCreatedTagResultSchema,
    MergeTagsResultSchema,
} from '@/contracts/db'
import { callRpc } from './rpc'
import { z } from 'zod'

// ============================================================================
// Tags
// ============================================================================

/**
 * Every tag the user owns and every tag on their transcripts, from one read,
 * so each link names a tag that is there. An unchanged library reads the same,
 * in the same order.
 */
export async function fetchTagsSnapshot(): Promise<{ tags: Tag[]; links: TranscriptTag[] }> {
    const entries = await callRpc('tags_snapshot', TagsSnapshotResultSchema)
    return {
        tags: entries.map(({ tag }) => tag),
        links: entries.flatMap(({ tag, transcript_ids }) =>
            transcript_ids.map((transcript_id) => ({ transcript_id, tag_id: tag.id }))),
    }
}

/** Put a tag on a transcript. Already there counts as done. */
export async function addTranscriptTag(transcriptId: string, tagId: string): Promise<void> {
    await callRpc('add_transcript_tag', { p_transcript_id: transcriptId, p_tag_id: tagId })
}

/** Take a tag off a transcript. Not there counts as done. */
export async function removeTranscriptTag(transcriptId: string, tagId: string): Promise<void> {
    await callRpc('remove_transcript_tag', { p_transcript_id: transcriptId, p_tag_id: tagId })
}

/**
 * Create a tag under an id the caller chose and put it on a transcript. The
 * outcome says whether it is new, was already there under that id, or another
 * tag with the name was used instead.
 */
export async function createTranscriptTag(
    transcriptId: string,
    tagId: string,
    name: string,
    color: string
): Promise<CreateTranscriptTagResult> {
    return callRpc('create_transcript_tag', {
        p_transcript_id: transcriptId,
        p_tag_id: tagId,
        p_name: name,
        p_color: color,
    }, CreateTranscriptTagResultSchema)
}

/** Undo creating a tag on a transcript: deleted, kept (used elsewhere) or gone. */
export async function undoCreatedTag(transcriptId: string, tagId: string): Promise<UndoCreatedTagResult> {
    return callRpc('undo_created_tag', { p_transcript_id: transcriptId, p_tag_id: tagId }, UndoCreatedTagResultSchema)
}

/** Rename a tag everywhere. `expectedName` is the name last read. */
export async function renameTag(tagId: string, expectedName: string, name: string): Promise<Tag> {
    return callRpc('rename_tag', {
        p_tag_id: tagId,
        p_expected_name: expectedName,
        p_name: name,
    }, TagSchema)
}

/** Recolour a tag everywhere. `expectedColor` is the colour last read. */
export async function setTagColor(tagId: string, expectedColor: string, color: string): Promise<Tag> {
    return callRpc('set_tag_color', {
        p_tag_id: tagId,
        p_expected_color: expectedColor,
        p_color: color,
    }, TagSchema)
}

/** Delete a tag and take it off every transcript. False when it was already gone. */
export async function deleteTag(tagId: string): Promise<boolean> {
    return callRpc('delete_tag', { p_tag_id: tagId }, z.boolean())
}

/** Fold one tag into another. `merged` is false when `fromId` was already gone. */
export async function mergeTags(fromId: string, intoId: string): Promise<MergeTagsResult> {
    return callRpc('merge_tags', { p_from: fromId, p_into: intoId }, MergeTagsResultSchema)
}
