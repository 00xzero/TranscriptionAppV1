// Addresses and made-up secrets of the browser-test stack. Everything runs on
// this machine, on ports the developer's own stack (543xx, 3000, 8288) and the
// database tests (553xx) don't use.
import { homedir } from 'node:os'
import path from 'node:path'

export const PORTS = { app: 3100, fakes: 3101, inngest: 8388, supabase: 564 }
export const APP_URL = `http://127.0.0.1:${PORTS.app}`
/** The same app as a container (Inngest's, the function's) reaches it: 127.0.0.1 there is the container itself. */
export const APP_FROM_CONTAINERS = `http://host.docker.internal:${PORTS.app}`
export const FAKES_URL = `http://127.0.0.1:${PORTS.fakes}`
export const INNGEST_URL = `http://127.0.0.1:${PORTS.inngest}`
export const SUPABASE_URL = `http://127.0.0.1:${PORTS.supabase}21`
/** The functions that receive the results too big for the app's own server. */
export const RECEIVERS = { deepgram: `${SUPABASE_URL}/functions/v1/deepgram-results`, elevenlabs: `${SUPABASE_URL}/functions/v1/elevenlabs-results` }

export const WORKOS_CLIENT_ID = 'client_e2e'
export const WORKOS_ISSUER = `${FAKES_URL}/user_management/${WORKOS_CLIENT_ID}`
export const PROJECT_ID = 'transcription-app-e2e'
export const INNGEST_CONTAINER = `${PROJECT_ID}-inngest`

/** Signing key, logs, the app's copy and its build. Kept between runs. */
export const STATE = process.env.E2E_STATE ?? path.join(homedir(), '.cache', PROJECT_ID)
export const LOGS = path.join(STATE, 'logs')

export const WEBHOOK_SECRET = 'e2e0'.repeat(10)
/** One each, so a request carrying another engine's key is refused. */
export const ENGINE_KEYS = { deepgram: 'e2e-deepgram', soniox: 'e2e-soniox', assemblyai: 'e2e-assemblyai', elevenlabs: 'e2e-elevenlabs', speechmatics: 'e2e-speechmatics' }
/** ElevenLabs calls back to an address kept in its account, named by this. */
export const ELEVENLABS_WEBHOOK_ID = 'e2e-webhook'

/** What the app runs with. Supabase's keys are its public local-development ones. */
export function appEnv({ anonKey, serviceKey }) {
  return {
    NEXT_PUBLIC_APP_URL: APP_URL,
    NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    WORKOS_API_HOSTNAME: '127.0.0.1',
    WORKOS_API_PORT: String(PORTS.fakes),
    WORKOS_API_HTTPS: 'false',
    WORKOS_CLIENT_ID,
    WORKOS_API_KEY: 'sk_test_e2e',
    WORKOS_ISSUER,
    WORKOS_COOKIE_PASSWORD: 'e2e-cookie-password-of-32-characters',
    NEXT_PUBLIC_WORKOS_REDIRECT_URI: `${APP_URL}/auth/callback`,
    INNGEST_DEV: '1',
    INNGEST_BASE_URL: INNGEST_URL,
    INNGEST_SERVE_ORIGIN: APP_FROM_CONTAINERS,
    DEEPGRAM_API_URL: `${FAKES_URL}/deepgram/v1`,
    DEEPGRAM_API_KEY: ENGINE_KEYS.deepgram,
    DEEPGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
    SONIOX_API_URL: `${FAKES_URL}/soniox/v1`,
    SONIOX_API_KEY: ENGINE_KEYS.soniox,
    SONIOX_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ASSEMBLYAI_API_URL: `${FAKES_URL}/assemblyai`,
    ASSEMBLYAI_API_KEY: ENGINE_KEYS.assemblyai,
    ASSEMBLYAI_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ELEVENLABS_API_URL: `${FAKES_URL}/elevenlabs/v1`,
    ELEVENLABS_API_KEY: ENGINE_KEYS.elevenlabs,
    ELEVENLABS_WEBHOOK_ID,
    ELEVENLABS_WEBHOOK_SECRET: WEBHOOK_SECRET,
    SPEECHMATICS_API_URL: `${FAKES_URL}/speechmatics/v2`,
    SPEECHMATICS_API_KEY: ENGINE_KEYS.speechmatics,
    SPEECHMATICS_WEBHOOK_SECRET: WEBHOOK_SECRET,
    NEXT_TELEMETRY_DISABLED: '1',
  }
}

/** What the function runs with, beside what Supabase gives it. */
export const FUNCTION_ENV = {
  APP_URL: APP_FROM_CONTAINERS,
  DEEPGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
  ELEVENLABS_WEBHOOK_SECRET: WEBHOOK_SECRET,
}

/** Nothing here may ever reach a real service. */
export function assertLocal(env) {
  for (const [name, value] of Object.entries(env)) {
    if (!/^https?:/.test(value) || value === APP_FROM_CONTAINERS) continue
    const { hostname, port } = new URL(value)
    const ours = Object.values(PORTS).map(String).includes(port) || port.startsWith(String(PORTS.supabase))
    if (hostname !== '127.0.0.1' || !ours) throw new Error(`${name}=${value} is not part of the browser-test stack`)
  }
}
