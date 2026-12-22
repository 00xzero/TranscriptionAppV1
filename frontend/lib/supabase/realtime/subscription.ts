/**
 * The page's one live-update channel. The database sends a private signal
 * naming the list that changed (`broadcast_list_change`), never any row data,
 * and that list reloads. While signals can't arrive, both lists are polled.
 *
 * This module never touches list data: `reconciliation.ts` decides when a
 * requested reload runs.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createClient } from '@/infra/supabase/client'
import type { RealtimeChannel } from '@supabase/supabase-js'
import type { ConnectionStatus, ListReloads, ListTable } from './types'

const POLLING_INTERVAL_MS = 5000
/** Reopening a channel the library won't rejoin: these, then every 10 s. */
const REOPEN_MS = [1000, 2000, 5000]
const SLOW_REOPEN_MS = 10_000

type SignalMessage = { payload?: { table?: unknown } }

const channelLifecycles = new Map<string, Promise<void>>()

/** Opens and removals of one topic's channel run strictly in turn. */
function enqueueChannelLifecycle(topic: string, operation: () => Promise<void>): Promise<void> {
    const previous = channelLifecycles.get(topic) ?? Promise.resolve()
    const current = previous.catch(() => undefined).then(operation)
    channelLifecycles.set(topic, current)
    void current.finally(() => {
        if (channelLifecycles.get(topic) === current) channelLifecycles.delete(topic)
    }).catch(() => undefined)
    return current
}

export function useListSignals(
    userId: string | null,
    lists: Record<ListTable, ListReloads>
): ConnectionStatus {
    const [connection, setConnection] = useState<{
        userId: string | null
        status: ConnectionStatus
    }>({ userId: null, status: 'connecting' })

    const listsRef = useRef(lists)
    useLayoutEffect(() => {
        listsRef.current = lists
    })

    useEffect(() => {
        if (!userId) return

        const supabase = createClient()
        const topic = `projects-v1:${userId}`
        const registered = () =>
            supabase.getChannels().filter((candidate) => candidate.topic === `realtime:${topic}`)

        let active = true
        // Callbacks from any other channel, such as one being replaced, are ignored.
        let channel: RealtimeChannel | null = null
        let polling: ReturnType<typeof setInterval> | null = null
        let reopenTimeout: ReturnType<typeof setTimeout> | null = null
        let reopenAttempts = 0
        let loggedFailure = false

        const report = (status: ConnectionStatus) => setConnection({ userId, status })

        const pollLists = () => {
            listsRef.current.projects.poll()
            listsRef.current.transcripts.poll()
        }

        const onConnected = () => {
            if (polling) clearInterval(polling)
            polling = null
            reopenAttempts = 0
            loggedFailure = false
            report('connected')
            listsRef.current.projects.requestReload('connected')
            listsRef.current.transcripts.requestReload('connected')
        }

        // An outage lasts until the next connection, however many failures the
        // library reports in between: the first starts polling and its clock.
        const onLost = () => {
            if (polling) return
            report('connecting')
            polling = setInterval(() => {
                report('disconnected')
                pollLists()
            }, POLLING_INTERVAL_MS)
        }

        const reopenLater = () => {
            onLost()
            if (reopenTimeout) return
            reopenTimeout = setTimeout(() => {
                reopenTimeout = null
                open()
            }, REOPEN_MS[reopenAttempts] ?? SLOW_REOPEN_MS)
            reopenAttempts += 1
        }

        const open = () => {
            const opening = enqueueChannelLifecycle(topic, async () => {
                if (!active) return
                await supabase.realtime.setAuth()
                // A channel whose removal failed is still registered, and asking
                // for the topic again would hand it back instead of a new one.
                for (const leftover of registered()) {
                    if (!active) return
                    await supabase.removeChannel(leftover)
                }
                if (!active) return
                if (registered().length > 0) {
                    throw new Error('The previous channel could not be removed')
                }

                const opened = supabase.channel(topic, { config: { private: true } })
                channel = opened
                opened
                    .on('broadcast', { event: 'changed' }, (message: SignalMessage) => {
                        if (!active || channel !== opened) return
                        const table = message.payload?.table
                        if (table === 'projects' || table === 'transcripts') {
                            listsRef.current[table].requestReload('signal')
                        }
                    })
                    .subscribe((status) => {
                        if (!active || channel !== opened) return
                        if (status === 'SUBSCRIBED') {
                            onConnected()
                        } else if (status === 'CLOSED') {
                            // The library rejoins after an error or a timeout, never after this.
                            channel = null
                            reopenLater()
                        } else {
                            onLost()
                        }
                    })
            })
            void opening.catch((error: unknown) => {
                if (!active) return
                if (!loggedFailure) {
                    loggedFailure = true
                    console.error('[realtime] Could not open the live update channel; still trying:', error)
                }
                reopenLater()
            })
        }

        // Until the first connection counts as an outage too: it may never come.
        onLost()
        open()
        // A signal can be lost while connected, and nothing would say so.
        window.addEventListener('focus', pollLists)

        return () => {
            active = false
            window.removeEventListener('focus', pollLists)
            if (polling) clearInterval(polling)
            if (reopenTimeout) clearTimeout(reopenTimeout)
            const closing = channel
            channel = null
            if (!closing) return
            // If this fails, the next open() on the topic tries again.
            void enqueueChannelLifecycle(topic, async () => {
                await supabase.removeChannel(closing)
            }).catch((error: unknown) => {
                console.error('[realtime] Could not remove the live update channel:', error)
            })
        }
    }, [userId])

    if (!userId) return 'disconnected'
    return connection.userId === userId ? connection.status : 'connecting'
}
