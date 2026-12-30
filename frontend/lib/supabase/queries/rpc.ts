/**
 * Helpers the query modules share: request checks, callRpc and paging.
 */
import { createClient } from '@/infra/supabase/client'
import type { Database } from '@/infra/supabase/types'
import { NewSpeakerSegmentChangeSchema, SegmentSpeakerChangeSchema, SegmentTextEditSchema } from '@/contracts/db'
import { z } from 'zod'

const PAGE_SIZE = 1000

/**
 * A request's arguments, checked before anything is sent. A malformed one is
 * refused as the database refuses invalid arguments (SP003), so it is never
 * taken for an answer that could not be read, whose write may have happened.
 */
export function requestArgs<T>(schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value)
    if (!parsed.success) throw Object.assign(new Error(`Invalid request: ${parsed.error.message}`), { code: 'SP003' })
    return parsed.data
}

type Functions = Database['public']['Functions']
type RpcName = keyof Functions

// The arguments a call sends null on purpose, by function. Postgres accepts
// null for any argument, but the generated types can't say so; only these are
// widened. Each key must be a real argument of that function.
type NullableArgs = CheckedArgs<{
    update_transcript_title_guarded: 'p_expected_title' | 'p_title'
    move_transcripts: 'p_project_id'
    return_transcripts_to_project: 'p_from' | 'p_to'
    set_transcript_meeting_date: 'p_expected_date' | 'p_meeting_date'
    split_segment: 'p_expected_speaker_id'
    rejoin_segments: 'p_expected_speaker_id' | 'p_expected_next_speaker_id'
    correct_segments_to_person: 'p_person_id' | 'p_new_person_name' | 'p_new_person_id'
    set_person_organisation: 'p_expected_organisation_id' | 'p_organisation_id' | 'p_new_organisation_name'
}>
type CheckedArgs<T extends { [N in keyof T]: N extends RpcName ? keyof Functions[N]['Args'] : never }> = T

type RpcArgs<N extends RpcName> = {
    [K in keyof Functions[N]['Args']]: N extends keyof NullableArgs
        ? K extends NullableArgs[N] ? Functions[N]['Args'][K] | null : Functions[N]['Args'][K]
        : Functions[N]['Args'][K]
}
// A function without parameters takes no arguments object; any other requires
// one. The name must be one function: for a union of names the arguments would
// be checked only against what the functions share, so a union takes nothing.
type ArgsPart<N extends RpcName> = true extends IsUnion<N>
    ? [arguments_need_a_single_function_name: never]
    : string extends keyof Functions[N]['Args'] ? [] : [args: RpcArgs<N>]
type IsUnion<T, All = T> = T extends unknown ? ([All] extends [T] ? false : true) : never

function isSchema(value: unknown): value is z.ZodType {
    return typeof (value as { safeParse?: unknown } | null)?.safeParse === 'function'
}

type RpcCall = PromiseLike<{ data: unknown; error: unknown }> & { abortSignal(signal: AbortSignal): RpcCall }

/**
 * Call a database function from the browser. A database error is thrown as
 * it came; an answer the schema can't read throws its ZodError, which callers
 * take as "the outcome is unknown". Without a schema the answer is ignored.
 * A read may end with a signal that aborts it; never a write, whose outcome
 * would then be unknown. The moves (`moveTranscripts`) are the exception: they
 * can be sent again, and their callers handle a lost answer.
 */
export function callRpc<N extends RpcName, T>(name: N, ...rest: [...ArgsPart<N>, z.ZodType<T>]): Promise<T>
export function callRpc<N extends RpcName, T>(name: N, ...rest: [...ArgsPart<N>, z.ZodType<T>, AbortSignal | undefined]): Promise<T>
export function callRpc<N extends RpcName>(name: N, ...rest: ArgsPart<N>): Promise<void>
export async function callRpc(name: RpcName, ...rest: unknown[]): Promise<unknown> {
    // Taken off whether or not it was given, so an undefined one isn't left as the last argument.
    const signal = rest.at(-1) === undefined || rest.at(-1) instanceof AbortSignal ? (rest.pop() as AbortSignal | undefined) : undefined
    const schema = isSchema(rest.at(-1)) ? (rest.pop() as z.ZodType) : undefined
    const client = createClient()
    // The one cast: supabase-js can't type rpc() while the name is still a type
    // parameter, nor the null arguments above. The signatures check callers.
    const rpc = client.rpc.bind(client) as unknown as (fn: string, args?: unknown) => RpcCall
    const call = rest.length === 0 ? rpc(name) : rpc(name, rest[0])
    const { data, error } = await (signal ? call.abortSignal(signal) : call)
    if (error) throw error
    return schema?.parse(data)
}

/** For functions whose answer may be null where the caller expects a list. */
export function emptyIfNull<T>(schema: z.ZodType<T>): z.ZodType<T> {
    return z.preprocess((value) => value ?? [], schema) as z.ZodType<T>
}

export const SegmentTextEditsSchema = z.array(SegmentTextEditSchema).min(1)
export const SegmentSpeakerChangesSchema = z.array(SegmentSpeakerChangeSchema)
export const NewSpeakerSegmentChangesSchema = z.array(NewSpeakerSegmentChangeSchema)

export type PageResult<T> = {
    data: T[] | null
    error: unknown
}

export async function paginateRows<T>(
    fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
    keyOf: (row: T) => string = (row) => (row as { id: string }).id
): Promise<T[]> {
    const rowsById = new Map<string, T>()
    let offset = 0

    while (true) {
        const { data, error } = await fetchPage(offset, offset + PAGE_SIZE - 1)
        if (error) throw error
        if (!data || data.length === 0) break

        for (const row of data) {
            const key = keyOf(row)
            if (!rowsById.has(key)) rowsById.set(key, row)
        }
        if (data.length < PAGE_SIZE) break
        offset += PAGE_SIZE
    }

    return [...rowsById.values()]
}
