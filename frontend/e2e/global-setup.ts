import { up } from './stack/stack.mjs'

export default async function globalSetup() {
  const keys = await up()
  process.env.E2E_SERVICE_KEY = keys.serviceKey
  process.env.E2E_ANON_KEY = keys.anonKey
}
