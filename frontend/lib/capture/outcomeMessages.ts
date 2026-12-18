export function captureOutcomeNextStep(outcome: string | null): string | null {
  if (outcome === 'saved_needs_retry') {
    return 'Select Transcribe in Library to start transcription.'
  }
  if (outcome === 'saved_status_unknown') {
    return 'Check Library to see if transcription started.'
  }
  return null
}

export function savedCaptureMessage(outcome: string | null): string | null {
  const nextStep = captureOutcomeNextStep(outcome)
  return nextStep ? `Recording saved. ${nextStep}` : null
}
