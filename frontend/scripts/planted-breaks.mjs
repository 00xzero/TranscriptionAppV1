#!/usr/bin/env node
// Proves the tests catch breakages. Each file in planted-breaks/ breaks one
// feature on purpose and names the test that must fail. Every patch is applied
// on its own to a throwaway copy, so your checkout is never changed. The test
// has to pass there first, without the break.
//
//   npm run test:breaks               # every break
//   npm run test:breaks -- recording  # those whose file name contains "recording"
//   npm run test:breaks -- --quick    # those a browser isn't needed for
//   npm run test:breaks -- --part=1/3 # every third one, to share them between machines
//   npm run test:breaks -- --browser  # the others, for the full run: without trying each test
//                                     # unbroken first, as GitHub's other jobs do that
//
// A patch starts with a sentence on what a person would see, then:
//   test: <runner> <arguments>   the command that should catch it (run with npx)
//   fails: <text>                the name of the test that has to fail
//   at: <code>                   browser tests only: the line it has to fail on, so
//                                a stack that is down doesn't pass for a catch; or the
//                                message of that check, when it sits in a shared helper
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { copyApp, FRONTEND } from './app-copy.mjs'

const PATCHES = path.join(FRONTEND, 'planted-breaks')

function run(command, args, cwd) {
  // The browser-test stack needs the migrations, which are outside the copy.
  const env = { ...process.env, E2E_INFRA: path.join(FRONTEND, '..', 'infra', 'supabase') }
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (result.error) throw result.error
  return { ok: result.status === 0, output: stripVTControlCharacters(`${result.stdout}${result.stderr}`) }
}

function header(text, key) {
  const value = text.match(new RegExp(`^${key}: (.+)$`, 'm'))?.[1].trim()
  if (!value) throw new Error(`no "${key}:" line`)
  return value
}

/** Whether the output reports a failure of the test with this name. */
function reportsFailure(output, name) {
  return output.split('\n').some((line) => /^\s*(✘|×|FAIL)/.test(line) && line.includes(name))
}

/** Whether Playwright's report on this test points at this line of code, or opens with this message. */
function failedAt(output, name, code) {
  const report = output.split(/^(?=\s+\d+\) \[)/m).find((part) => /^\s+\d+\) \[/.test(part) && part.split('\n')[0].includes(name))
  return report?.split('\n').some((line) => /^\s*(>\s*\d+ \||Error: )/.test(line) && line.includes(code)) ?? false
}

const quick = process.argv.includes('--quick')
const browser = process.argv.includes('--browser')
const filter = process.argv.slice(2).find((argument) => !argument.startsWith('--')) ?? ''
const [part, parts] = (process.argv.find((argument) => argument.startsWith('--part='))?.slice(7) ?? '1/1').split('/').map(Number)
if (!(part >= 1 && part <= parts)) throw new Error('--part takes the form 1/3')
const needsBrowser = (name) => header(readFileSync(path.join(PATCHES, name), 'utf8'), 'test').startsWith('playwright')
const names = readdirSync(PATCHES)
  .filter((name) => name.endsWith('.patch') && name.includes(filter) && !(quick && needsBrowser(name)) && !(browser && !needsBrowser(name)))
  .sort()
  .filter((_, index) => index % parts === part - 1)
if (names.length === 0) {
  console.error(`No planted break matches "${filter}".`)
  process.exit(1)
}

const copy = mkdtempSync(path.join(tmpdir(), 'planted-breaks-'))
let missed = 0
/** What each command says of the unbroken app: a test already failing there proves nothing. */
const unbroken = new Map()
function outputUnbroken(runner, args) {
  const command = [runner, ...args].join(' ')
  if (!unbroken.has(command)) unbroken.set(command, run('npx', ['--no-install', runner, ...args], copy))
  return unbroken.get(command)
}

try {
  copyApp(copy)

  // Every patch, chosen or not, so one that a change left behind shows on the pull request.
  for (const name of readdirSync(PATCHES).filter((file) => file.endsWith('.patch'))) {
    const applies = run('git', ['apply', '--check', path.join(PATCHES, name)], copy)
    if (!applies.ok) {
      missed += 1
      console.log(`✗ ${name}: the patch no longer applies: update it\n${applies.output}`)
    }
  }

  for (const name of names) {
    const patch = path.join(PATCHES, name)
    const text = readFileSync(patch, 'utf8')
    const [runner, ...args] = header(text, 'test').split(' ')
    const expected = header(text, 'fails')
    const line = runner === 'playwright' ? header(text, 'at') : null

    const before = browser ? null : outputUnbroken(runner, args)
    if (before && !before.ok) {
      missed += 1
      console.log(`✗ ${name.replace(/\.patch$/, '')}: its test already fails without the break\n${before.output.split('\n').slice(-80).join('\n')}`)
      continue
    }

    const applied = run('git', ['apply', patch], copy)
    let problem = null
    if (!applied.ok) {
      problem = `the patch no longer applies: update it\n${applied.output}`
    } else {
      const { ok, output } = run('npx', ['--no-install', runner, ...args], copy)
      if (ok) problem = 'NOT CAUGHT: every test still passed'
      else if (!reportsFailure(output, expected) || (line && !failedAt(output, expected, line))) {
        problem = `failed for another reason than "${expected}"${line ? ` at "${line}"` : ''}\n${output.split('\n').slice(-80).join('\n')}`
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
console.log(`\n${Math.max(0, names.length - missed)} of ${names.length} planted breaks caught.`)
process.exit(missed ? 1 : 0)
