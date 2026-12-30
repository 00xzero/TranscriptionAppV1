#!/usr/bin/env node
// The browser-test stack: real Supabase, Inngest, ffmpeg and a production build
// of the app, with stand-ins for WorkOS and the engines (fakes.mjs).
//
//   node e2e/stack/stack.mjs up     start it, or bring what is running up to date
//   node e2e/stack/stack.mjs down   stop it and delete its database
//
// `up` starts only what is missing, and rebuilds the app only when its code
// changed. Playwright calls it before every run. On GitHub its two slow parts
// are done side by side first, while the browser is installed:
//
//   node e2e/stack/stack.mjs services   everything but the app
//   node e2e/stack/stack.mjs build      the app; needs nothing running
import { spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac, generateKeyPairSync } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { copyApp, FRONTEND } from '../../scripts/app-copy.mjs'
import {
  APP_FROM_CONTAINERS, APP_URL, FAKES_URL, INNGEST_CONTAINER, INNGEST_URL, LOGS, PORTS, PROJECT_ID, RECEIVERS, STATE, SUPABASE_URL, WORKOS_ISSUER, FUNCTION_ENV,
  appEnv, assertLocal,
} from './config.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP = path.join(STATE, 'app')
/** Holds one folder, with a new name each time: Docker Desktop loses one it had mounted that is deleted and made again. */
const SUPABASE = path.join(STATE, 'supabase-stacks')
const supabaseFolder = () => existsSync(SUPABASE) ? readdirSync(SUPABASE).map((name) => path.join(SUPABASE, name))[0] : undefined
const KEY = path.join(STATE, 'workos-key.json')
// Hosted's builds, as in scripts/test-db-clean.sh: keep the two in step.
const POSTGRES_VERSION = '17.6.1.063'
const STORAGE_VERSION = 'v1.80.2'
// The version docker-compose.dev.yml runs.
const INNGEST_IMAGE = 'inngest/inngest:v1.59.0'
const log = (message) => console.log(`[stack] ${message}`)

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options })
  if (result.error?.code === 'ENOENT') throw new Error(`${command} is not installed`)
  if (result.status !== 0) {
    throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed:\n${`${result.stdout}${result.stderr}`.slice(-4000)}`)
  }
  return result.stdout
}

const answers = (url) => fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'manual' }).then((r) => r.status < 500, () => false)

async function waitFor(what, check, seconds, logFile) {
  for (const until = Date.now() + seconds * 1000; Date.now() < until;) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const tail = logFile && existsSync(logFile) ? `\n${readFileSync(logFile, 'utf8').slice(-3000)}` : ''
  throw new Error(`${what} did not start${tail}`)
}

// --- Our own processes: one pid file each, so only what we started is stopped. ---

const pidFile = (name) => path.join(STATE, `${name}.pid`)

function stop(name) {
  if (!existsSync(pidFile(name))) return
  const pid = Number(readFileSync(pidFile(name), 'utf8'))
  try { process.kill(-pid, 'SIGTERM') } catch { /* already gone */ }
  rmSync(pidFile(name))
}

async function start(name, args, { cwd, env, url }) {
  stop(name)
  await waitFor(`Port ${new URL(url).port} is still in use by something else, so ${name}`, async () => !(await answers(url)), 10)
  const logFile = path.join(LOGS, `${name}.log`)
  const out = openSync(logFile, 'w')
  const child = spawn(process.execPath, args, { cwd, env, detached: true, stdio: ['ignore', out, out] })
  writeFileSync(pidFile(name), String(child.pid))
  child.unref()
  await waitFor(name, () => answers(url), 60, logFile)
}

/** One hash for the files below these folders, to tell when something must be restarted or rebuilt. */
function hashOf(root, wanted) {
  const hash = createHash('sha256')
  const visit = (folder) => {
    for (const entry of readdirSync(folder).sort()) {
      const file = path.join(folder, entry)
      const relative = path.relative(root, file)
      if (!wanted(relative)) continue
      if (statSync(file).isDirectory()) visit(file)
      else hash.update(relative).update(readFileSync(file))
    }
  }
  visit(root)
  return hash.digest('hex')
}

function changed(name, hash) {
  const file = path.join(STATE, `${name}.hash`)
  return { yes: !existsSync(file) || readFileSync(file, 'utf8') !== hash, done: () => writeFileSync(file, hash), forget: () => rmSync(file, { force: true }) }
}

// --- The parts. ---

function signingKey() {
  if (existsSync(KEY)) return
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  writeFileSync(KEY, JSON.stringify({ ...privateKey.export({ format: 'jwk' }), kid: 'e2e', alg: 'RS256', use: 'sig' }))
}

async function fakes() {
  const hash = hashOf(HERE, (file) => file.endsWith('.mjs') && file !== 'stack.mjs')
  const code = changed('fakes', hash)
  if (!code.yes && await answers(`${FAKES_URL}/test/health`)) return
  log('Starting the stand-ins for WorkOS and the engines')
  await start('fakes', [path.join(HERE, 'fakes.mjs')], { env: process.env, url: `${FAKES_URL}/test/health` })
  code.done()
}

function supabaseConfig() {
  const infra = path.join(FRONTEND, '..', 'infra', 'supabase')
  // A copy of the app being tested (planted breaks) has no infra beside it.
  const source = existsSync(infra) ? infra : process.env.E2E_INFRA
  let text = readFileSync(path.join(source, 'config.toml'), 'utf8')
  const set = (pattern, value) => {
    if (!pattern.test(text)) throw new Error(`config.toml no longer matches ${pattern}`)
    text = text.replace(pattern, value)
  }
  set(/^project_id = ".*"$/m, `project_id = "${PROJECT_ID}"`)
  set(/\b543(\d\d)\b/g, `${PORTS.supabase}$1`)
  set(/^issuer_url = .*$/m, `issuer_url = "${WORKOS_ISSUER}"`)
  for (const section of ['db.seed', 'studio', 'local_smtp']) {
    set(new RegExp(`(^\\[${section.replace('.', '\\.')}\\]\\n(?:(?!\\[).*\\n)*?)enabled = true`, 'm'), '$1enabled = false')
  }
  return { text, migrations: path.join(source, 'migrations'), functions: path.join(source, 'functions') }
}

const supabase = (...args) =>
  run('supabase', [...args, '--workdir', supabaseFolder()], { env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' } })

function stopSupabase() {
  const folder = supabaseFolder()
  if (!folder) return
  supabase('stop', '--no-backup')
  rmSync(folder, { recursive: true })
}

async function database() {
  const { text, migrations, functions } = supabaseConfig()
  const notTheirEnv = (file) => !path.basename(file).startsWith('.env')
  const functionEnv = Object.entries(FUNCTION_ENV).map(([name, value]) => `${name}=${value}\n`).join('')
  const hash = createHash('sha256').update(text).update(hashOf(migrations, () => true)).update(hashOf(functions, notTheirEnv))
    .update(functionEnv).update(readFileSync(KEY)).digest('hex')
  const setup = changed('supabase', hash)
  if (setup.yes || !(await answers(`${SUPABASE_URL}/storage/v1/status`))) {
    log('Starting Supabase from the migrations')
    stopSupabase()
    const folder = path.join(SUPABASE, String(Date.now()), 'supabase')
    mkdirSync(path.join(folder, '.temp'), { recursive: true })
    writeFileSync(path.join(folder, 'config.toml'), text)
    cpSync(migrations, path.join(folder, 'migrations'), { recursive: true })
    cpSync(functions, path.join(folder, 'functions'), { recursive: true, filter: notTheirEnv })
    writeFileSync(path.join(folder, 'functions', '.env'), functionEnv)
    writeFileSync(path.join(folder, '.temp', 'postgres-version'), POSTGRES_VERSION)
    writeFileSync(path.join(folder, '.temp', 'storage-version'), STORAGE_VERSION)
    supabase('start', '-x', 'studio,imgproxy,mailpit,logflare,vector,supavisor,postgres-meta')
    setup.done()
  }
  // They answer 500 without their settings; Supabase itself answers 503 until they run.
  for (const [engine, url] of Object.entries(RECEIVERS)) {
    await waitFor(`The function that receives ${engine}'s results`, () => fetch(url, { signal: AbortSignal.timeout(5000) }).then((r) => r.status < 500, () => false), 60)
  }
  const status = supabase('status', '-o', 'env')
  const value = (name) => {
    const found = status.match(new RegExp(`^${name}="(.*)"$`, 'm'))?.[1]
    if (!found) throw new Error(`supabase status has no ${name}`)
    return found
  }
  return { anonKey: value('ANON_KEY'), serviceKey: value('SERVICE_ROLE_KEY') }
}

async function inngest() {
  if (await answers(`${INNGEST_URL}/dev`)) return
  log('Starting Inngest')
  spawnSync('docker', ['rm', '-f', INNGEST_CONTAINER])
  run('docker', [
    'run', '-d', '--name', INNGEST_CONTAINER, '-p', `127.0.0.1:${PORTS.inngest}:8288`,
    '--add-host', 'host.docker.internal:host-gateway', INNGEST_IMAGE,
    'inngest', 'dev', '-u', `${APP_FROM_CONTAINERS}/api/inngest`, '--no-discovery',
  ])
  await waitFor('Inngest', () => answers(`${INNGEST_URL}/dev`), 60)
}

/**
 * The keys Supabase will have once it is up: its command line signs the same
 * ones on every machine. Should that change, `up` builds again with the real ones.
 */
function expectedKeys() {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const key = (role) => {
    const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ iss: 'supabase-demo', role, exp: 1983812996 })}`
    return `${body}.${createHmac('sha256', 'super-secret-jwt-token-with-at-least-32-characters-long').update(body).digest('base64url')}`
  }
  return { anonKey: key('anon'), serviceKey: key('service_role') }
}

/** Builds the app if its code or settings changed. Returns whether it did, and what to run it with. */
function build(keys) {
  const settings = appEnv(keys)
  assertLocal(settings)
  // Only what a process needs from the shell: a setting left there for the
  // hosted project must not reach the build.
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...settings }
  // Tests, their stack and documents can change without a rebuild.
  const notApp = /^(node_modules|\.next|\.e2e|\.env.*|e2e|__tests__|__mocks__|scripts|planted-breaks|test-results|playwright-report|next-env\.d\.ts|tsconfig\.tsbuildinfo|.*\.md|(vitest|playwright)\..*)$/
  const hash = createHash('sha256').update(JSON.stringify(settings)).update(hashOf(FRONTEND, (file) => !notApp.test(file))).digest('hex')
  const code = changed('app', hash)
  if (code.yes) {
    mkdirSync(LOGS, { recursive: true })
    code.forget()
    stop('app')
    log('Building the app')
    copyApp(APP)
    run(process.execPath, ['node_modules/next/dist/bin/next', 'build'], { cwd: APP, env })
    code.done()
  }
  return { built: code.yes, env }
}

async function app(keys) {
  const { built, env } = build(keys)
  if (!built && await answers(`${APP_URL}/auth`)) return
  log('Starting the app')
  await start('app', ['node_modules/next/dist/bin/next', 'start', '-p', String(PORTS.app), '-H', '0.0.0.0'], { cwd: APP, env, url: `${APP_URL}/auth` })
}

/**
 * Tells Inngest which functions this build has, and where the app is. Checked
 * on every start: with a wrong address, every transcript just stays queued.
 */
async function register() {
  run('curl', ['-sf', '-X', 'PUT', `${APP_URL}/api/inngest`])
  await waitFor('The link from Inngest to the app', async () => {
    const response = await fetch(`${INNGEST_URL}/v0/gql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ apps { url connected } }' }),
    })
    const { data } = await response.json()
    return data.apps.length === 1 && data.apps[0].connected && data.apps[0].url.startsWith(`${APP_FROM_CONTAINERS}/`)
  }, 20)
}

async function services() {
  mkdirSync(LOGS, { recursive: true })
  signingKey()
  await fakes()
  // Supabase reads the stand-in's signing keys as it starts, so it comes after.
  const [keys] = await Promise.all([database(), inngest()])
  return keys
}

export async function up() {
  const keys = await services()
  await app(keys)
  await register()
  return keys
}

export function down() {
  stop('app')
  stop('fakes')
  spawnSync('docker', ['rm', '-f', INNGEST_CONTAINER])
  stopSupabase()
  for (const name of ['supabase', 'fakes']) rmSync(path.join(STATE, `${name}.hash`), { force: true })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = { up, down, services, build: () => build(expectedKeys()) }[process.argv[2]]
  if (!command) {
    console.error('Usage: node e2e/stack/stack.mjs up | down | services | build')
    process.exit(2)
  }
  try {
    await command()
    log({ up: `Ready: ${APP_URL} (logs in ${LOGS})`, down: 'Stopped' }[process.argv[2]] ?? `Done: ${process.argv[2]}`)
  } catch (error) {
    console.error(`[stack] ${error.message}`)
    process.exit(1)
  }
}
