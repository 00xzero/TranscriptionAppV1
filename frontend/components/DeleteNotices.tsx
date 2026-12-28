'use client'

import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Notice } from '@/components/ui/notice'
import { toast } from '@/components/ui/toaster'
import { deleteReport } from '@/core/transcripts/delete'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useBeforeUnloadGuard } from '@/lib/recording/useBeforeUnloadGuard'
import { deleteQueue, useDeletes, type DeleteRun, type DeleteTrouble } from '@/lib/transcripts/deleteQueue'
import { focusableInList } from '@/lib/transcripts/focusableInList'

/**
 * What the delete queue is doing, on every page: how far it has got, with
 * Stop, and what it couldn't delete, until that is read. Mounted once, inside
 * the account's part of the app: when that goes, the queue stops with it.
 */
export function DeleteNotices() {
  const { run, troubles } = useDeletes()
  useBeforeUnloadGuard(run !== null)

  useEffect(() => {
    deleteQueue.open((done) => {
      const title = deleteReport(done)
      if (title) toast({ title })
    })
    return deleteQueue.close
  }, [])

  const refused = troubles.filter(({ reason }) => reason !== null)
  const unconfirmed = troubles.filter(({ reason }) => reason === null)
  const said = run?.phase === 'paused' ? pausedText(run)
    : troubles.length > 0 ? [refused, unconfirmed].filter((each) => each.length > 0).map(troubleTitle).join('. ')
      : run ? `Deleting ${run.total === 1 ? `“${run.current.title}”` : `${run.total} transcripts`}` : ''

  return (
    <>
      <p aria-live="polite" className="sr-only">{said}</p>
      {refused.length > 0 && <TroubleNotice troubles={refused} />}
      {unconfirmed.length > 0 && <TroubleNotice troubles={unconfirmed} />}
      {run && <RunNotice run={run} />}
    </>
  )
}

const TITLE = 'min-w-0 font-serif text-base italic [overflow-wrap:anywhere]'

const pausedText = ({ current, waiting }: DeleteRun) =>
  `We couldn’t confirm that “${current.title}” was deleted. Check your connection.${
    waiting > 0 ? ` ${waiting} more ${waiting === 1 ? 'is' : 'are'} waiting.` : ''}`

function RunNotice({ run }: { run: DeleteRun }) {
  const { current, position, total, waiting, phase } = run
  if (phase === 'paused') {
    return (
      <Notice label="Deleting">
        <p className={TITLE}>Not confirmed</p>
        <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">{pausedText(run)}</p>
        <Actions>
          <NoticeButton onPress={deleteQueue.resume}>Try again</NoticeButton>
          <NoticeButton onPress={deleteQueue.stop}>Stop</NoticeButton>
        </Actions>
      </Notice>
    )
  }
  return (
    <Notice label="Deleting">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <p className={`${TITLE} tabular-nums`}>
          {phase === 'stopping' ? 'Stopping…' : total === 1 ? 'Deleting…' : `Deleting ${position} of ${total}`}
        </p>
        {/* One that is under way can't be stopped, only not asked about again. */}
        {(waiting > 0 || phase === 'asking-again') && <NoticeButton onPress={deleteQueue.stop}>Stop</NoticeButton>}
      </div>
      <p className="mt-1 truncate text-sm text-muted">
        {phase === 'asking-again' ? 'No answer yet. Trying again…' : current.title}
      </p>
      {total > 1 && (
        <div aria-hidden="true" className="mt-2 h-[3px] overflow-hidden rounded-full bg-subtle-hover">
          <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${((position - 1) / total) * 100}%` }} />
        </div>
      )}
    </Notice>
  )
}

const troubleTitle = (troubles: readonly DeleteTrouble[]) => {
  const what = troubles.length === 1 ? `“${troubles[0].title}”` : `${troubles.length} transcripts`
  return troubles[0].reason === null ? `Not confirmed: ${what}` : `Couldn’t finish deleting ${what}`
}

/** Those refused, or those no answer came for: never both, since they are told apart in words. */
function TroubleNotice({ troubles }: { troubles: readonly DeleteTrouble[] }) {
  const { userId } = useAuth()
  const refused = troubles[0].reason !== null
  const title = troubleTitle(troubles)
  return (
    <Notice label={title} error={refused}>
      <div className="flex items-start justify-between gap-3">
        <p className={TITLE}>{title}</p>
        <IconButton
          label="Dismiss"
          icon={<X className="h-4 w-4" aria-hidden="true" />}
          className="-mr-1.5 -mt-0.5 text-current"
          onClick={(event) => keepingFocus(event, () => deleteQueue.dismiss(troubles))}
        />
      </div>
      {!refused && (
        <p className="mt-1 text-sm text-muted">
          No answer came, so {troubles.length === 1 ? 'it' : 'they'} may have been deleted. Try again to make sure.
        </p>
      )}
      {troubles.length === 1 ? refused && <p className="mt-1 text-sm opacity-80">{troubles[0].reason}</p> : (
        <ul tabIndex={0} aria-label="Transcripts" className="mt-1.5 max-h-40 space-y-1.5 overflow-y-auto text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current/50">
          {troubles.map(({ id, title, reason }) => (
            <li key={id} className="[overflow-wrap:anywhere]">
              <span className="font-medium">{title}</span>
              {reason && <span className="block opacity-80">{reason}</span>}
            </li>
          ))}
        </ul>
      )}
      <Actions>
        <NoticeButton onPress={() => { if (userId) deleteQueue.add(troubles, userId) }}>Try again</NoticeButton>
      </Actions>
    </Notice>
  )
}

const Actions = ({ children }: { children: ReactNode }) => <div className="mt-2 flex flex-wrap gap-2">{children}</div>

/** Pressing it can take it away: the keyboard then goes on from the list. */
function keepingFocus(event: { currentTarget: HTMLElement }, act: () => void) {
  const held = event.currentTarget === document.activeElement
  act()
  // Once the rows it lets go of can be used again.
  if (held) window.setTimeout(() => focusableInList()?.focus({ preventScroll: true }), 0)
}

function NoticeButton({ onPress, children }: { onPress: () => void; children: ReactNode }) {
  return (
    <Button size="sm" className="shrink-0" onClick={(event) => keepingFocus(event, onPress)}>{children}</Button>
  )
}
