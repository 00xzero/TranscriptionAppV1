// A copy of the app to build or break without touching the checkout. It leaves
// out every .env file, so a copy can never reach the hosted project.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const FRONTEND = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const LEFT_OUT = new Set(['node_modules', '.next', '.e2e', 'test-results', 'playwright-report'])

/** Real files, not a link to the folder, which Turbopack refuses. Hard links where the system has them. */
function copyModules(from, to) {
  rmSync(to, { recursive: true, force: true })
  if (spawnSync('cp', ['-al', from, to]).status === 0) return
  rmSync(to, { recursive: true, force: true })
  // macOS: a copy-on-write clone.
  if (spawnSync('cp', ['-cR', from, to]).status === 0) return
  rmSync(to, { recursive: true, force: true })
  cpSync(from, to, { recursive: true, verbatimSymlinks: true })
}

/** Makes `target` match the checkout, keeping its installed packages and build cache when they still fit. */
export function copyApp(target) {
  mkdirSync(target, { recursive: true })
  for (const entry of readdirSync(target)) {
    if (entry !== 'node_modules' && entry !== '.next') rmSync(path.join(target, entry), { recursive: true, force: true })
  }
  cpSync(FRONTEND, target, {
    recursive: true,
    filter: (source) => !LEFT_OUT.has(path.relative(FRONTEND, source)) && !path.basename(source).startsWith('.env'),
  })
  const lock = path.join(FRONTEND, 'node_modules', '.package-lock.json')
  const installed = existsSync(lock) ? readFileSync(lock, 'utf8') : ''
  const stamp = path.join(target, 'node_modules', '.copied-from')
  if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== installed) {
    copyModules(path.join(FRONTEND, 'node_modules'), path.join(target, 'node_modules'))
    writeFileSync(stamp, installed)
  }
}
