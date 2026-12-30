/**
 * The app's public address as transcription engines reach it: their callbacks
 * and, in local dev, the media proxy. An explicit tunnel (DEEPGRAM_CALLBACK_URL,
 * named for the first engine) wins over NEXT_PUBLIC_APP_URL. Null when neither
 * is set.
 */
export function getPublicBaseUrl(): string | null {
    const tunnel = process.env.DEEPGRAM_CALLBACK_URL
    if (tunnel) return tunnel.replace('/api/webhooks/deepgram', '').replace(/\/$/, '')
    const appUrl = process.env.NEXT_PUBLIC_APP_URL
    return appUrl ? appUrl.replace(/\/$/, '') : null
}

/**
 * Where Deepgram sends its results, which can be too big for this app's own
 * server: the Supabase function in infra/supabase/functions/deepgram-results,
 * which tells the app. With local Supabase, the app's public address forwards to it
 * (next.config.mjs), as it does for media links.
 */
export function getResultReceiverUrl(): string | null {
    const base = process.env.DEEPGRAM_USE_PROXY === 'true' ? getPublicBaseUrl() : process.env.NEXT_PUBLIC_SUPABASE_URL
    return base ? `${base.replace(/\/$/, '')}/functions/v1/deepgram-results` : null
}
