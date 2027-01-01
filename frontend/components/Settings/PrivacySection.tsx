import { Group, Row } from './parts'

// Each sentence says what the code does (.docs/how-it-works/settings.md lists
// where). Change them together.
const ENGINES = [
  {
    name: 'Deepgram',
    text: 'Holds your audio only while it processes it. We opt out of model improvement. It keeps a log of each request for 90 days.',
  },
  { name: 'Soniox', text: 'We ask Soniox to delete its copy after we save the result.' },
  {
    name: 'AssemblyAI',
    text: 'We use its EU servers by default, and ask it to delete its copy after we save the result.',
  },
  {
    name: 'ElevenLabs',
    text: 'Its servers are in the United States. We ask it to delete its copy after we save the result; its backups can hold it for up to 30 days more, and its logs may keep some of it.',
  },
  {
    name: 'Speechmatics',
    text: 'We use its EU servers, and ask it to delete its copy after we save the result.',
  },
]

export function PrivacySection() {
  return (
    <>
      <Group>
        <Row
          id="audio"
          hint="Olivetti stores your uploads, recordings, transcripts, key terms and the original results. The engine you choose for a transcript also gets its audio, and the key terms it can use."
          below={
            <dl className="mt-3 divide-y divide-subtle-border border-t border-subtle-border">
              {ENGINES.map(({ name, text }) => (
                <div key={name} className="py-3">
                  <dt className="text-sm text-foreground">{name}</dt>
                  <dd className="mt-0.5 text-[13px] leading-snug text-muted">{text}</dd>
                </div>
              ))}
              <div className="py-3">
                <dt className="text-sm text-foreground">Retries and deletion</dt>
                <dd className="mt-0.5 text-[13px] leading-snug text-muted">
                  Soniox and AssemblyAI normally keep a copy for 30 days unless it is deleted sooner. Speechmatics keeps one for 7 days. ElevenLabs gives no time limit. We may leave one there for a retry. Deleting a transcript removes its audio and results from Olivetti. Deleting can take a while. A record of a failure can stay for 30 days.
                </dd>
              </div>
              <div className="py-3">
                <dt className="text-sm text-foreground">Deleting your account</dt>
                <dd className="mt-0.5 text-[13px] leading-snug text-muted">
                  Removes your transcripts, audio, results, projects, people and tags from Olivetti, usually within minutes, and your sign-in at WorkOS. Your Google or Microsoft account may still list the connection until you remove it there. A marker without your name or email stays for a day. Database backups keep the text, but not the audio, for about a week. WorkOS doesn&apos;t say how long its own backups keep deleted accounts. Settings saved in your other browsers stay there until you clear them.
                </dd>
              </div>
            </dl>
          }
        />
      </Group>
      <Group title="Your data">
        <Row id="exportData" hint="You'll be able to download your transcripts and audio together. For now, you can export one transcript at a time." />
      </Group>
    </>
  )
}
