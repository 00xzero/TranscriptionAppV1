"use client"

import { useCallback, useEffect, useRef, useState } from 'react'
import {
    runCaptureUpload,
    validateFile,
    type CaptureUploadSuccess,
    type UploadBytes,
} from '@/lib/capture/upload'
import { abandonCaptureSubmission, createCaptureSubmission, type CaptureSubmission } from './submission'
import type { TranscriptionOptions } from '@/contracts/transcription-options'
import { useAuth } from '@/lib/auth/AuthProvider'

type UseCapture = {
    isUploading: boolean
    error: string | null
    progress: 'idle' | 'creating' | 'uploading' | 'starting' | 'done'
    uploadBytes: UploadBytes | null
  upload: (
        file: File,
        title: string,
        keyTerms: string[],
        projectId?: string | null,
        transcriptionOptions?: TranscriptionOptions
    ) => Promise<CaptureUploadSuccess | null>
    resetError: () => void
    validateFile: (file: File) => string | null
}

/**
 * Hook for file upload and transcription triggering.
 *
 * Flow:
 * 1. Create transcript via /api/transcripts
 * 2. Upload file to Supabase storage
 * 3. Start transcription via /api/transcripts/{id}/start
 */
export function useCapture(): UseCapture {
    const { userId, ready } = useAuth()
    const submissionRef = useRef<CaptureSubmission | null>(null)
    const inFlight = useRef<object | null>(null)
    useEffect(() => {
        return () => {
            const submission = submissionRef.current
            if (submission) {
                submission.abandoned = true // Account change/unmount is not destructive abandonment.
                submission.controller?.abort()
                void submission.transfer?.terminate()
                submission.transfer = undefined
            }
            submissionRef.current = null
            inFlight.current = null
        }
    }, [userId])
    const [isUploading, setIsUploading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [progress, setProgress] = useState<UseCapture['progress']>('idle')
    const [uploadBytes, setUploadBytes] = useState<UploadBytes | null>(null)

    const resetError = useCallback(() => {
        if (!inFlight.current && submissionRef.current) {
            abandonCaptureSubmission(submissionRef.current)
            submissionRef.current = null
        }
        setError(null)
        setProgress('idle')
    }, [])

    const upload = useCallback(async (
        file: File,
        title: string,
        keyTerms: string[],
        projectId?: string | null,
        transcriptionOptions?: TranscriptionOptions
    ): Promise<CaptureUploadSuccess | null> => {
        if (inFlight.current) return null
        const attempt = {}
        inFlight.current = attempt
        setError(null)
        setIsUploading(true)
        setProgress('creating')
        setUploadBytes(null)

        try {
            if (!ready || !userId) {
                setError('Sign in before uploading audio.')
                setProgress('idle')
                return null
            }
            let submission = submissionRef.current
            if (!submission || submission.file !== file || submission.userId !== userId) {
                if (submission) abandonCaptureSubmission(submission)
                submission = createCaptureSubmission(userId, crypto.randomUUID(), file, 'file')
                submissionRef.current = submission
            }
            const result = await runCaptureUpload(file, title, keyTerms, {
                userId,
                uploadIntentId: submission.uploadIntentId,
                submission,
                onProgress: (stage) => {
                    if (submissionRef.current !== submission || submission.abandoned) return
                    setProgress(stage)
                    if (stage === 'uploading') setUploadBytes({ sent: 0, total: file.size })
                },
                onUploadBytes: (sent, total) => {
                    if (submissionRef.current === submission && !submission.abandoned) setUploadBytes({ sent, total })
                },
                projectId,
                transcriptionOptions,
            })

            if (submissionRef.current !== submission || submission.abandoned) return null
            if (result.kind === 'validation_error' || result.kind === 'failure') {
                setError(result.message)
                setProgress('idle')
                return null
            }

            if (result.outcome !== 'started') {
                setError(result.message ?? null)
                setProgress('idle')
            }

            submissionRef.current = null
            return {
                transcriptId: result.transcriptId,
                outcome: result.outcome,
                message: result.message,
                warning: result.warning,
            }
        } finally {
            if (inFlight.current === attempt) {
                inFlight.current = null
                setIsUploading(false)
                setUploadBytes(null)
            }
        }
    }, [userId, ready])

    return {
        isUploading,
        error,
        progress,
        uploadBytes,
        upload,
        resetError,
        validateFile
    }
}
