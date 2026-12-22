'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Tag } from '@/contracts/db'
import { keepUnchanged } from '@/core/keep-unchanged'
import { SendClosed, type Send } from '@/lib/editor/untilAnswered'
import { fetchTags, fetchTranscriptTags } from '@/lib/supabase/queries'
import { tagWriteFailure } from './failures'
import type { TagsEdit, TagsSnapshot } from './snapshot'

export type TagWrite<T> = {
  /** Shown at once and kept on top of every reload until the write settles. */
  edit?: TagsEdit
  /** Sends the write once. */
  send: () => Promise<T>
  /**
   * Sends it through another sender instead, such as the editor's, which
   * resends until answered. If that sender stops waiting while a request is
   * still out (the editor closed), the store keeps the edit and settles it on
   * that request's own answer.
   */
  via?: Send
  /** Folds the confirmed answer into the loaded snapshot. */
  settle?: (snapshot: TagsSnapshot, result: T) => TagsSnapshot
  /** Writes naming the same tag run one after another. */
  tagIds?: readonly string[]
}

export type TagsStore = {
  /** False until the first load settles, whether or not it worked. */
  ready: boolean
  /** True once tags have loaded: until then the tag box takes no changes. */
  loaded: boolean
  /** Set while there is nothing to show because the first load failed. */
  error: unknown
  /** Every tag, A–Z. */
  tags: readonly Tag[]
  tag(id: string): Tag | undefined
  /** The tags on one transcript, A–Z. */
  tagsOf(transcriptId: string): readonly Tag[]
  /** How many of these transcripts carry a tag; links to transcripts no longer listed don't count. */
  countFor(tagId: string, transcriptIds: ReadonlySet<string>): number
  /** Resolves false when the read failed; overtaken by a newer reload, it answers with that one's result. */
  reload(): Promise<boolean>
  /**
   * Runs a write. Its edit shows at once; once answered, the answer joins the
   * snapshot. On failure only this edit is dropped, never an older snapshot
   * restored; an unknown outcome also reads again until a read works. The
   * error is passed on.
   */
  write<T>(request: TagWrite<T>): Promise<T>
}

const byName = (a: Tag, b: Tag) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
const NO_TAGS: readonly Tag[] = []
const sameTags = (a: readonly Tag[], b: readonly Tag[]) =>
  a.length === b.length && a.every((tag, index) => tag === b[index])
// Reads of tags and links taken together before a pair that disagrees is kept anyway.
const CONSISTENT_READS = 3
const READ_BACK_FIRST_WAIT_MS = 1_000
const READ_BACK_MAX_WAIT_MS = 15_000

// Outside the app shell (tests of a single surface, mostly) there are no tags
// and every write is sent as it is.
const DETACHED: TagsStore = {
  ready: true,
  loaded: true,
  error: null,
  tags: NO_TAGS,
  tag: () => undefined,
  tagsOf: () => NO_TAGS,
  countFor: () => 0,
  reload: async () => true,
  write: (request) => request.send(),
}

const TagsContext = createContext<TagsStore>(DETACHED)

type Pending = { id: number; edit: TagsEdit }

/**
 * The account's tags and which transcripts carry them, shared by every list
 * and the editor so they never disagree. There is no realtime subscription:
 * like the People directory it reads again whenever the window regains focus,
 * and after its own writes.
 *
 * A reload notes how many writes had been answered when it started. If any
 * more are answered before it returns, its result may predate them, so it is
 * thrown away and the read runs again: an answered write is never overwritten.
 */
export function TagsProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<TagsSnapshot | null>(null)
  // Whether a snapshot exists, readable from a write's answer.
  const hasSnapshot = useRef(false)
  const [pending, setPending] = useState<readonly Pending[]>([])
  const [error, setError] = useState<unknown>(null)
  const generation = useRef(0)
  const answered = useRef(0)
  const nextEdit = useRef(0)
  const queues = useRef(new Map<string, Promise<unknown>>())

  const latest = useRef<Promise<boolean>>(Promise.resolve(true))
  const mounted = useRef(true)

  const reload = useCallback((): Promise<boolean> => {
    const mine = ++generation.current
    const run = (async (): Promise<boolean> => {
      for (let reads = 1; ; reads++) {
        const startedAt = answered.current
        try {
          const [tags, links] = await Promise.all([fetchTags(), fetchTranscriptTags()])
          // A newer reload owns the result, and answers for this one too.
          if (generation.current !== mine) return latest.current
          if (answered.current !== startedAt) continue
          // Every link names an existing tag, so one naming a tag not read means
          // the two reads straddled a change made elsewhere: read both again.
          const read = new Set(tags.map((tag) => tag.id))
          if (reads < CONSISTENT_READS && links.some((link) => !read.has(link.tag_id))) continue
          hasSnapshot.current = true
          setSnapshot((current) => {
            if (!current) return { tags, links }
            const kept = {
              tags: keepUnchanged(current.tags, tags, (tag) => tag.id),
              links: keepUnchanged(current.links, links, (link) => `${link.transcript_id}:${link.tag_id}`),
            }
            return kept.tags === current.tags && kept.links === current.links ? current : kept
          })
          setError(null)
          return true
        } catch (caught) {
          if (generation.current !== mine) return latest.current
          console.error('[tags] Failed to load:', caught)
          setError(caught)
          return false
        }
      }
    })()
    latest.current = run
    return run
  }, [])

  // Reads until a read works, for a write whose outcome is not known: what the
  // screen shows must catch up with what the database holds.
  const readBack = useCallback(async () => {
    for (let wait = READ_BACK_FIRST_WAIT_MS; mounted.current; wait = Math.min(wait * 2, READ_BACK_MAX_WAIT_MS)) {
      if (await reload()) return
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }, [reload])

  useEffect(() => {
    mounted.current = true
    void reload()
    const onFocus = () => { void reload() }
    window.addEventListener('focus', onFocus)
    return () => {
      mounted.current = false
      window.removeEventListener('focus', onFocus)
    }
  }, [reload])

  const write = useCallback(<T,>({ edit, send, via, settle, tagIds = [] }: TagWrite<T>): Promise<T> => {
    const id = ++nextEdit.current
    // A write with nothing to fold in keeps its own edit once confirmed.
    const confirm = settle ?? (edit ? (current: TagsSnapshot) => edit(current) : undefined)
    if (edit) setPending((current) => [...current, { id, edit }])
    const drop = () => setPending((current) => current.filter((entry) => entry.id !== id))

    const accept = (result: T) => {
      answered.current++
      // With nothing loaded there is nothing to fold the answer into: read it instead.
      if (!hasSnapshot.current) void readBack()
      else if (confirm) setSnapshot((current) => (current ? confirm(current, result) : current))
      drop()
    }
    const fail = (caught: unknown) => {
      drop()
      if (tagWriteFailure(caught) === 'unknown') void readBack()
    }
    // Settles once a request the sender stopped waiting for has its answer.
    let late: Promise<unknown> = Promise.resolve()

    const before = Promise.allSettled(tagIds.map((tagId) => queues.current.get(tagId)).filter(Boolean))
    const run = before.then(async () => {
      let last: Promise<T> | null = null
      const attempt = () => (last = send())
      try {
        const result = await (via ? via(attempt) : attempt())
        accept(result)
        return result
      } catch (caught) {
        // A request may still be out, or one went unanswered: its own answer decides.
        if (caught instanceof SendClosed && last) late = (last as Promise<T>).then(accept, fail)
        else fail(caught)
        throw caught
      }
    })

    const settled = run.catch(() => undefined).then(() => late)
    for (const tagId of tagIds) queues.current.set(tagId, settled)
    void settled.then(() => {
      for (const tagId of tagIds) if (queues.current.get(tagId) === settled) queues.current.delete(tagId)
    })
    return run
  }, [readBack])

  const view = useMemo(
    () => (snapshot ? pending.reduce((current, entry) => entry.edit(current), snapshot) : null),
    [snapshot, pending],
  )

  // Each transcript's tags as last handed out: the same array until they change.
  const lastTagsOf = useRef<ReadonlyMap<string, readonly Tag[]>>(new Map())

  const store = useMemo<TagsStore>(() => {
    const tags = view ? [...view.tags].sort(byName) : NO_TAGS
    const byId = new Map(tags.map((tag) => [tag.id, tag]))
    const linked = new Map<string, Tag[]>()
    for (const link of view?.links ?? []) {
      const tag = byId.get(link.tag_id)
      if (!tag) continue
      const list = linked.get(link.transcript_id)
      if (list) list.push(tag)
      else linked.set(link.transcript_id, [tag])
    }
    const onTranscript = new Map<string, readonly Tag[]>()
    for (const [transcriptId, list] of linked) {
      list.sort(byName)
      const last = lastTagsOf.current.get(transcriptId)
      onTranscript.set(transcriptId, last && sameTags(last, list) ? last : list)
    }
    lastTagsOf.current = onTranscript
    const withTag = new Map<string, Set<string>>()
    for (const link of view?.links ?? []) {
      const transcripts = withTag.get(link.tag_id)
      if (transcripts) transcripts.add(link.transcript_id)
      else withTag.set(link.tag_id, new Set([link.transcript_id]))
    }
    return {
      ready: snapshot !== null || error !== null,
      loaded: snapshot !== null,
      error: snapshot === null ? error : null,
      tags,
      tag: (tagId) => byId.get(tagId),
      tagsOf: (transcriptId) => onTranscript.get(transcriptId) ?? NO_TAGS,
      countFor: (tagId, transcriptIds) => {
        let count = 0
        for (const transcriptId of withTag.get(tagId) ?? []) if (transcriptIds.has(transcriptId)) count++
        return count
      },
      reload,
      write,
    }
  }, [view, snapshot, error, reload, write])

  return <TagsContext.Provider value={store}>{children}</TagsContext.Provider>
}

export function useTags(): TagsStore {
  return useContext(TagsContext)
}
