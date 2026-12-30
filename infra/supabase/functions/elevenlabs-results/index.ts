/** Starts the receiver on Supabase. What it does is in receiver.ts. */

import { receive } from './receiver.ts'

declare const Deno: {
  env: { get(name: string): string | undefined }
  serve(handler: (request: Request) => Promise<Response>): void
}

Deno.serve((request) => receive(request, {
  appUrl: Deno.env.get('APP_URL'),
  secret: Deno.env.get('ELEVENLABS_WEBHOOK_SECRET'),
}))
