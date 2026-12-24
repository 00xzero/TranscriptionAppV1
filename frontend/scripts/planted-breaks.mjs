#!/usr/bin/env node
// Proves the tests catch breakages. Each file in planted-breaks/ breaks one
// feature on purpose and names the test that must fail. Every patch is applied
// on its own to a throwaway copy, so your checkout is never changed.
//
//   npm run test:breaks               # every break
//   npm run test:breaks -- recording  # those whose file name contains "recording"
//
// A patch starts with a sentence on what a person would see, then:
//   test: <runner> <arguments>   the command that should catch it (run with npx)
//   fails: <text>                the name of the test that has to fail
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FRONTEND = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const PATCHES = path.join(FRONTEND, 'planted-breaks')
const SKIP = new Set(['node_modules', '.next', 'test-results', 'playwright-report'])

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (result.error) throw result.error
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` }
}

function header(text, key) {
  const value = text.match(new RegExp(`^${key}: (.+)$`, 'm'))?.[1].trim()
  if (!value) throw new Error(`no "${key}:" line`)
  return value
}

/** Whether the output reports a failure of the test with this name. */
function reportsFailure(output, name) {
  return output.split('\n').some((line) => /^\s*(●|✕|✘|×|FAIL)/.test(line) && line.includes(name))
}

const filter = process.argv[2] ?? ''
const names = readdirSync(PATCHES).filter((name) => name.endsWith('.patch') && name.includes(filter)).sort()
if (names.length === 0) {
  console.error(`No planted break matches "${filter}".`)
  process.exit(1)
}

const copy = mkdtempSync(path.join(tmpdir(), 'planted-breaks-'))
let missed = 0
try {
  cpSync(FRONTEND, copy, {
    recursive: true,
    filter: (source) => !SKIP.has(path.relative(FRONTEND, source)) && !path.basename(source).startsWith('.env'),
  })
  // Linked file by file where possible: Turbopack refuses a symlinked node_modules.
  if (!run('cp', ['-al', path.join(FRONTEND, 'node_modules'), copy], FRONTEND).ok) {
    cpSync(path.join(FRONTEND, 'node_modules'), path.join(copy, 'node_modules'), { recursive: true })
  }

  for (const name of names) {
    const patch = path.join(PATCHES, name)
    const text = readFileSync(patch, 'utf8')
    const [runner, ...args] = header(text, 'test').split(' ')
    const expected = header(text, 'fails')

    const applied = run('git', ['apply', patch], copy)
    let problem = null
    if (!applied.ok) {
      problem = `the patch no longer applies: update it\n${applied.output}`
    } else {
      const { ok, output } = run('npx', ['--no-install', runner, ...args], copy)
      if (ok) problem = 'NOT CAUGHT: every test still passed'
      else if (!reportsFailure(output, expected)) {
        problem = `failed for another reason than "${expected}"\n${output.split('\n').slice(-40).join('\n')}`
      }
      const undone = run('git', ['apply', '-R', patch], copy)
      if (!undone.ok) throw new Error(`could not undo ${name}: ${undone.output}`)
    }
    if (problem) missed += 1
    console.log(`${problem ? '✗' : '✓'} ${name.replace(/\.patch$/, '')}${problem ? `: ${problem}` : ''}`)
  }
} finally {
  rmSync(copy, { recursive: true, force: true })
}
console.log(`\n${names.length - missed} of ${names.length} planted breaks caught.`)
process.exit(missed ? 1 : 0)
