'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { runCaptureUpload, validateFile, type CaptureUploadSuccess, type CaptureTransferPhase, type UploadBytes } from './upload'
import { abandonCaptureSubmission, createCaptureSubmission, type CaptureSubmission } from './submission'
import { randomUuid } from '@/lib/ids'
import { useOnlineStatus } from './useOnlineStatus'
import { useBeforeUnloadGuard } from '@/lib/recording/useBeforeUnloadGuard'
import { canCancelRecordingUpload } from '@/lib/recording/uploadProgress'
import { ACCOUNT_CHANGED_MESSAGE } from '@/lib/auth/account-boundary'
import { useAuth } from '@/lib/auth/AuthProvider'
import type { TranscriptionOptions } from '@/contracts/transcription-options'

type FilePhase = CaptureTransferPhase | 'creating' | null

export function useCapture() {
  const { userId, ready, accountChange, hasStopped } = useAuth()
  const online = useOnlineStatus()
  const submissionRef = useRef<CaptureSubmission | null>(null)
  const inFlight = useRef<object | null>(null)
  const generation = useRef(0)
  const phaseRef = useRef<FilePhase>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<'idle' | 'creating' | 'uploading' | 'starting' | 'done'>('idle')
  const [phase, setPhase] = useState<FilePhase>(null)
  const [uploadBytes, setUploadBytes] = useState<UploadBytes | null>(null)
  const [hasSubmission, setHasSubmission] = useState(false)
  const [fieldsLocked, setFieldsLocked] = useState(false)
  useBeforeUnloadGuard(Boolean(userId && !accountChange && (isUploading || hasSubmission)))

  useEffect(() => () => {
    const submission = submissionRef.current
    if (submission) {
      // Identity invalidation is not destructive abandonment.
      submission.abandoned = true
      submission.controller?.abort()
      void submission.transfer?.terminate()
      submission.transfer = undefined
    }
    generation.current++
    phaseRef.current = null
    submissionRef.current = null
    inFlight.current = null
  }, [userId, accountChange])

  const reset = useCallback(() => {
    if (submissionRef.current) abandonCaptureSubmission(submissionRef.current)
    generation.current++
    phaseRef.current = null
    submissionRef.current = null
    inFlight.current = null
    setHasSubmission(false)
    setFieldsLocked(false)
    setIsUploading(false)
    setPhase(null)
    setUploadBytes(null)
    setProgress('idle')
    setError(null)
  }, [])
  const resetError = useCallback(() => {
    if (!inFlight.current) reset()
  }, [reset])
  const cancel = useCallback(() => {
    if (canCancelRecordingUpload(phaseRef.current)) reset()
  }, [reset])

  const upload = useCallback(async (file: File, title: string, keyTerms: string[], projectId?: string | null,
    transcriptionOptions?: TranscriptionOptions): Promise<(CaptureUploadSuccess & { isCurrent: () => boolean }) | null> => {
    if (inFlight.current) return null
    if (!ready || !userId || accountChange || hasStopped?.()) {
      setError(accountChange ? ACCOUNT_CHANGED_MESSAGE : 'Sign in before uploading audio.')
      return null
    }
    let submission = submissionRef.current
    try {
      if (!submission || submission.file !== file || submission.userId !== userId) {
        const next = createCaptureSubmission(userId, randomUuid(), file, 'file')
        if (submission) abandonCaptureSubmission(submission)
        submission = next
        submissionRef.current = submission
      }
    } catch {
      setError('Could not prepare this upload. Try again.')
      return null
    }
    // Submission setup must succeed before taking the single-flight slot.
    const attempt = {}
    const attemptGeneration = ++generation.current
    inFlight.current = attempt
    const current = () => submissionRef.current === submission && inFlight.current === attempt &&
      !submission.abandoned && !hasStopped?.()
    const publish = () => {
      if (!current()) return
      setHasSubmission(true)
      setFieldsLocked(submission.createMayExist || Boolean(submission.canonical) || submission.linkingBegan)
    }
    setError(null)
    setIsUploading(true)
    phaseRef.current = 'creating'
    setPhase('creating')
    setProgress('creating')
    setUploadBytes(null)
    publish()
    try {
      const result = await runCaptureUpload(file, title, keyTerms, {
        userId, uploadIntentId: submission.uploadIntentId, submission, projectId, transcriptionOptions,
        onSubmissionChange: publish,
        onProgress: stage => {
          if (!current()) return
          setProgress(stage)
          if (stage === 'uploading') setUploadBytes({ sent: 0, total: file.size })
        },
        onTransferPhase: next => {
          if (!current()) return
          phaseRef.current = next
          setPhase(next)
        },
        onUploadBytes: (sent, total) => { if (current()) setUploadBytes({ sent, total }) },
      })
      if (!current()) return null
      if (result.kind !== 'success') {
        setError(result.message)
        setProgress('idle')
        publish()
        if (result.kind === 'validation_error') {
          submissionRef.current = null
          setHasSubmission(false)
          setFieldsLocked(false)
        }
        return null
      }
      submissionRef.current = null
      setHasSubmission(false)
      setFieldsLocked(false)
      return { transcriptId: result.transcriptId, outcome: result.outcome, message: result.message, warning: result.warning,
        isCurrent: () => generation.current === attemptGeneration && !accountChange && !hasStopped?.() }
    } finally {
      if (inFlight.current === attempt) {
        inFlight.current = null
        setIsUploading(false)
        phaseRef.current = null
        setPhase(null)
        setUploadBytes(null)
      }
    }
  }, [userId, ready, accountChange, hasStopped])

  const phaseMessage = phase === 'single_transfer' ? 'Uploading file… This transfer must finish before it can be canceled.'
    : phase === 'linking' ? 'Saving audio to the transcript…'
      : phase === 'starting' ? 'Starting transcription…' : null
  return { isUploading, error: accountChange ? ACCOUNT_CHANGED_MESSAGE : error, progress, phase, phaseMessage,
    uploadBytes, upload, resetError, cancel, validateFile, fieldsLocked, hasSubmission,
    hasRetry: hasSubmission && !isUploading, online, canCancel: isUploading && canCancelRecordingUpload(phase) }
}
