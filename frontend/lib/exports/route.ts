import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import { generateDocx, generateMarkdown, generateTxt, generateVtt, normalizeFilename } from '@/core/exports'
import { createClient } from '@/infra/supabase/server'
import { dayAtUtc, meetingDay } from '@/core/transcripts/meeting-date'
import { fetchExportData, type ExportData } from '@/lib/supabase/export-data'
import { normalizeDownloadTitle } from './filename'

/** The person's time zone, sent by the export dialog; UTC when it is missing or no such place. */
function requestedTimeZone(request: NextRequest): string {
  const timeZone = request.nextUrl.searchParams.get('time_zone')
  if (!timeZone) return 'UTC'
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone
  } catch {
    return 'UTC'
  }
}

interface RenderOptions { transcriptId: string; timeZone: string }

function documentOptions({ transcript, exportSegments, speakers }: ExportData, { timeZone }: RenderOptions) {
  return {
    transcriptTitle: transcript.title || 'Transcript',
    segments: exportSegments,
    speakers,
    durationSeconds: transcript.duration_seconds,
    // A meeting date is a day, not a moment: the same one in every time zone.
    ...(transcript.meeting_date
      ? { transcriptionDate: dayAtUtc(transcript.meeting_date), timeZone: 'UTC', dayOnly: true }
      : { transcriptionDate: new Date(transcript.created_at), timeZone }),
  }
}

const formats = {
  docx: {
    label: 'DOCX',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    render: async (data: ExportData, options: RenderOptions) => new Uint8Array(await generateDocx(documentOptions(data, options))),
  },
  md: {
    label: 'MD',
    contentType: 'text/markdown; charset=utf-8',
    render: (data: ExportData, options: RenderOptions) => generateMarkdown(documentOptions(data, options)),
  },
  txt: {
    label: 'TXT',
    contentType: 'text/plain; charset=utf-8',
    render: (data: ExportData, options: RenderOptions) => generateTxt(documentOptions(data, options)),
  },
  vtt: {
    label: 'VTT',
    contentType: 'text/vtt; charset=utf-8',
    render: (data: ExportData, { transcriptId }: RenderOptions) => generateVtt({
      segments: data.exportSegments,
      speakers: data.speakers,
      transcriptId,
    }),
  },
} as const

/** Server-side transport shared by the four format-specific route entrypoints. */
export function createExportHandler(format: keyof typeof formats) {
  const config = formats[format]
  return async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) {
    const { id: transcriptId } = await params
    const supabase = await createClient()
    const result = await fetchExportData(supabase, transcriptId)
    if (!result.success) {
      return NextResponse.json({ error: result.error.error }, { status: result.error.status })
    }

    const title = result.data.transcript.title || 'Transcript'
    const timeZone = requestedTimeZone(request)
    const date = meetingDay(result.data.transcript, timeZone)
    const suffix = `_${config.label}_${date}.${format}`
    const fallback = `${normalizeFilename(title) || 'Transcript'}${suffix}`
    const filename = `${normalizeDownloadTitle(title)}${suffix}`
    const content = await config.render(result.data, { transcriptId, timeZone })
    return new NextResponse(content, {
      headers: {
        'Content-Type': config.contentType,
        'Content-Disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      },
    })
  }
}
