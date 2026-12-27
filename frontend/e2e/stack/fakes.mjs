// Runs the stand-ins for WorkOS and the engines on one port. Tests steer them
// through /test/*, which answers only on this machine like the rest.
import http from 'node:http'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PORTS, STATE } from './config.mjs'
import { fakeEngines } from './fake-engines.mjs'
import { fakeWorkos } from './fake-workos.mjs'

const workos = fakeWorkos(JSON.parse(readFileSync(path.join(STATE, 'workos-key.json'), 'utf8')))
const engines = fakeEngines()

const forTests = {
  '/test/health': () => ({ ok: true }),
  '/test/account/create': (body) => workos.create(body).user,
  '/test/account/read': ({ email }) => {
    const account = workos.account(email)
    return account && { user: account.user, code: account.code, resetToken: account.resetToken ?? null }
  },
  '/test/account/change': ({ email, ...changes }) => void Object.assign(workos.account(email), changes),
  '/test/engine/plan': ({ owner, plan }) => void engines.plan(owner, plan),
  '/test/engine/release': ({ owner, plan }) => ({ released: engines.release(owner, plan) }),
  '/test/engine/repeat': ({ owner }) => engines.repeat(owner),
  '/test/engine/jobs': ({ owner }) => engines.jobs(owner),
}

http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${PORTS.fakes}`)
  let text = ''
  for await (const chunk of request) text += chunk
  const send = ([status, body]) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(body === null ? undefined : JSON.stringify(body))
  }
  try {
    const type = request.headers['content-type'] ?? ''
    const body = !text ? {}
      : type.includes('urlencoded') ? Object.fromEntries(new URLSearchParams(text))
      : type.includes('form-data') ? await new Response(text, { headers: { 'content-type': type } }).formData()
      : JSON.parse(text)
    if (forTests[url.pathname]) return send([200, await forTests[url.pathname](body) ?? {}])
    const answer = await engines.handle(request.method, url, request.headers, body)
      ?? await workos.handle(request.method, url, request.headers, body)
    if (!answer) {
      console.error(`Not faked: ${request.method} ${url.pathname}`)
      return send([404, { message: 'Not faked' }])
    }
    console.log(request.method, url.pathname, answer.redirect ? 303 : answer[0])
    if (!answer.redirect) return send(answer)
    response.writeHead(303, { location: answer.redirect, ...(answer.cookie && { 'set-cookie': answer.cookie }) })
    response.end()
  } catch (error) {
    console.error(request.method, url.pathname, error)
    send([500, { message: String(error) }])
  }
}).listen(PORTS.fakes, '127.0.0.1')
