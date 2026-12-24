import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/infra/supabase/server'
import { fetchEditorPageMetadata } from '@/lib/supabase/transcript-status'
import EditorScreen from './EditorScreen'

export default async function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  // The editor opens only finished transcripts, as the library and project
  // rows link: until then media preparation may replace the file it would play.
  // A row that can't be read is left to the editor's own errors, which offer Retry.
  const { missing, status, metadata } = await fetchEditorPageMetadata(await createClient(), id)
  if (missing) notFound()
  if (status !== null && status !== 'completed') {
    redirect('/transcripts')
  }

  return <EditorScreen key={id} transcriptId={id} initialMetadata={metadata} />
}
