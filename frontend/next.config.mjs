const allowedDevOrigins = ['localhost', '127.0.0.1']

if (process.env.DEEPGRAM_CALLBACK_URL) {
  try {
    allowedDevOrigins.push(new URL(process.env.DEEPGRAM_CALLBACK_URL).host)
  } catch {
    // Ignore malformed callback URLs in local development.
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: [...new Set(allowedDevOrigins)],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          // Not `form-action`: it blocks sign-in and sign-out, whose forms redirect off-site.
          {
            key: 'Content-Security-Policy',
            value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
          },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(self), geolocation=()',
          },
        ],
      },
    ]
  },
  // Local dev only: lets the engine fetch media in local Supabase through the app's
  // public tunnel. Only signed media links pass, and Storage checks each signature.
  // A rewrite, not a route: Next drops Content-Length from a route's response, and
  // Deepgram refuses a file without it.
  async rewrites() {
    if (process.env.DEEPGRAM_USE_PROXY !== 'true') return []
    const storage = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    const signedMedia = '/storage/v1/object/sign/media/:path*'
    // Results on their way in, to the functions that receive them.
    const results = ['deepgram', 'elevenlabs'].map((engine) => `/functions/v1/${engine}-results/:path*`)
    return [signedMedia, ...results].map((source) => ({ source, destination: `${storage}${source}` }))
  },
  // For those results: Next cuts what it forwards off at 10 MB otherwise.
  ...(process.env.DEEPGRAM_USE_PROXY === 'true' && { experimental: { proxyClientMaxBodySize: '60mb' } }),
  // Native binaries — must not go through bundler. NFT still traces them into
  // the function's deployment artifact at runtime.
  serverExternalPackages: ['@ffmpeg-installer/ffmpeg', '@ffprobe-installer/ffprobe'],
}

export default nextConfig
