'use client'

import { useEffect, useState } from 'react'
import { MicrophoneSelect, MicrophoneTest, microphonesKnown, unnamedMicrophone } from '@/components/CaptureModal/MicrophoneControls'
import { selectCodec } from '@/lib/recording/codecs'
import { useRecordingActive, useRecordingRecoveryPending } from '@/lib/recording/RecordingSessionContext'
import { isRemoteRecordingBlocking, useRemotePresenceStatus } from '@/lib/recording/RemotePresenceContext'
import { useMicTest } from '@/lib/recording/useMicTest'
import { Group, Row, SHARED_HERE } from './parts'

export function RecordingSection() {
  // Lets go of the microphone when this section goes, whatever took it away.
  const micTest = useMicTest()
  const [codecSupported] = useState(() => selectCodec() !== null)
  const recording = useRecordingActive()
  const recoveryPending = useRecordingRecoveryPending()
  const recordingElsewhere = isRemoteRecordingBlocking(useRemotePresenceStatus())
  const busy = recording || recoveryPending || recordingElsewhere
  const disabled = busy || !codecSupported
  const known = microphonesKnown(micTest)
  const { release } = micTest
  // A recording that starts in another tab needs the microphone more than a test does.
  useEffect(() => { if (busy) release() }, [busy, release])
  return (
    <Group>
      <Row
        id="microphone"
        hint={
          busy
            ? "You can't change it while there's a recording to finish."
            : known
              ? `${SHARED_HERE} Choosing one starts a test.`
              : `${SHARED_HERE} Test it to see your other microphones.`
        }
        below={
          <div className="mt-2">
            <MicrophoneTest micTest={micTest} disabled={disabled} codecSupported={codecSupported} onStop={release} />
          </div>
        }
      >
        {known ? (
          <MicrophoneSelect
            micTest={micTest}
            disabled={disabled}
            className="w-auto max-w-64 shrink-0 border-transparent bg-transparent hover:bg-subtle"
          />
        ) : (
          <span className="shrink-0 text-sm text-muted">{unnamedMicrophone()}</span>
        )}
      </Row>
    </Group>
  )
}
