/** Starts the receiver on Supabase. What it does is in receiver.ts. */

import { receive } from './receiver.ts'

declare const Deno: {
  env: { get(name: string): string | undefined }
  serve(handler: (request: Request) => Promise<Response>): void
}

Deno.serve((request) => receive(request, {
  supabaseUrl: Deno.env.get('SUPABASE_URL'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  appUrl: Deno.env.get('APP_URL'),
  secret: Deno.env.get('DEEPGRAM_WEBHOOK_SECRET'),
}))
