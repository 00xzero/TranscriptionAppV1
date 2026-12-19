import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { SignJWT, generateKeyPair, exportJWK } from 'jose'
import { sealData } from 'iron-session'

const app = 'http://localhost:39263'
const owner = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const profile = await mkdtemp(join(tmpdir(), 'pr163-browser-profile-'))
const downloads = join(profile, 'downloads')
await mkdir(downloads)
const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwk = { ...await exportJWK(publicKey), kid: 'smoke', alg: 'RS256', use: 'sig' }
const subject = 'user_pr163_smoke'
const token = await new SignJWT({ sid: 'session_smoke' }).setSubject(subject).setIssuedAt()
  .setExpirationTime('12h').setProtectedHeader({ alg: 'RS256', kid: 'smoke' }).sign(privateKey)
const now = new Date().toISOString()
const cookie = await sealData({
  user: { id: subject, email: 'pr163-smoke@example.invalid', createdAt: now, updatedAt: now },
  accessToken: token, refreshToken: 'smoke-refresh',
}, { password: 'recording-pr163-disposable-cookie-password' })
const rows = new Map()
const objects = new Map()
const calls = { create: 0, transfer: 0, link: 0, start: 0, tus: 0, tusHead: 0, tusPatch: 0, delete: 0 }
const report = { source: 'f84207a', backend: 'Disposable auth/database/Storage stand-ins, real installed TUS client and browser APIs', scenarios: {} }
const result = (name, data) => { report.scenarios[name] = data; console.log(name, JSON.stringify(data)) }
const creationBodies = []
const tusUploads = new Map()
let deleteCompleted = 0
let tusWorks = false, tusPatchMs = 0, deleteMs = 0, createRefusals = 0, singleFailures = 0
let createMs = 0, transferMs = 0, linkMs = 0, startMs = 0, startMode = 'ok', linkFails = 0, readFails = 0
async function body(req) {
  let raw = ''
  for await (const data of req) raw += data
  return JSON.parse(raw || '{}')
}
const service = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const send = (data, status = 200) => {
    res.writeHead(status, {
      'content-type': 'application/json', 'access-control-allow-origin': '*',
      'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
      'access-control-expose-headers': 'content-range', 'content-range': '*/*',
    })
    res.end(JSON.stringify(data))
  }
  try {
    if (req.method === 'OPTIONS') return send({})
    if (url.pathname.startsWith('/sso/jwks/')) return send({ keys: [jwk] })
    if (url.pathname === '/rest/v1/rpc/current_user_id') return send(owner)
    if (url.pathname === '/rest/v1/transcripts') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      if (req.method === 'PATCH') {
        calls.link++
        const data = await body(req)
        await sleep(linkMs)
        if (linkFails) { linkFails--; return send({ message: 'Synthetic link failure' }, 503) }
        const row = [...rows.values()].find(row => row.id === id)
        if (!row) return send({ message: 'Missing row' }, 404)
        row.source_object_key = data.source_object_key
        return send(req.headers.accept?.includes('object') ? { id } : [{ id }])
      }
      if (id && readFails && !linkFails) { readFails--; return send({ message: 'Synthetic read failure' }, 503) }
      return send([...rows.values()].filter(row => !id || row.id === id))
    }
    if (tusWorks && url.pathname.startsWith('/storage/v1/upload/resumable')) {
      const headers = { 'tus-resumable': '1.0.0', 'access-control-allow-origin': '*',
        'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,HEAD,DELETE,OPTIONS',
        'access-control-expose-headers': 'Upload-Offset,Upload-Length,Location,Tus-Resumable' }
      const id = url.pathname.split('/').at(-1)
      if (req.method === 'DELETE') { tusUploads.delete(id); res.writeHead(204, headers); return res.end() }
      if (req.method === 'POST') {
        calls.tus++
        const meta = Object.fromEntries(req.headers['upload-metadata'].split(',').map(pair => {
          const [name, value] = pair.trim().split(' '); return [name, Buffer.from(value ?? '', 'base64').toString()]
        }))
        let bytes = 0; for await (const chunk of req) bytes += chunk.length
        const id = String(tusUploads.size + 1)
        const upload = { offset: bytes, length: Number(req.headers['upload-length']), path: meta.objectName }
        tusUploads.set(id, upload)
        res.writeHead(201, { ...headers, location: 'http://127.0.0.1:39264/storage/v1/upload/resumable/' + id, 'upload-offset': String(bytes) })
        return res.end()
      }
      const upload = tusUploads.get(id)
      if (!upload) { res.writeHead(404, headers); return res.end() }
      if (req.method === 'HEAD') {
        calls.tusHead++; res.writeHead(200, { ...headers, 'upload-offset': String(upload.offset), 'upload-length': String(upload.length) }); return res.end()
      }
      if (req.method === 'PATCH') {
        calls.tusPatch++
        assert.equal(Number(req.headers['upload-offset']), upload.offset)
        for await (const chunk of req) upload.offset += chunk.length
        await sleep(tusPatchMs)
        res.writeHead(204, { ...headers, 'upload-offset': String(upload.offset) }); return res.end()
      }
    }
    if (url.pathname.includes('/storage/v1/object/info/')) {
      const path = decodeURIComponent(url.pathname.split('/media/')[1] ?? '')
      const upload = [...tusUploads.values()].find(u => u.path === path && u.offset === u.length)
      return upload ? send({ size: upload.length }) : send({ message: 'not found', statusCode: '404' }, 404)
    }
    if (url.pathname === '/storage/v1/upload/resumable' && req.method === 'POST') {
      calls.tus++
      for await (const _ of req) {}
      await sleep(2200)
      return send({}, 503)
    }
    if (url.pathname.startsWith('/storage/v1/object/media/') && req.method === 'POST') {
      calls.transfer++
      for await (const _ of req) {}
      if (objects.has(url.pathname) && req.headers['x-upsert'] !== 'true') return send({ message: 'Already exists' }, 409)
      objects.set(url.pathname, (objects.get(url.pathname) ?? 0) + 1)
      await sleep(transferMs)
      if (singleFailures) { singleFailures--; return send({ message: 'Synthetic transfer failure' }, 503) }
      return send({ Key: url.pathname })
    }
    return send([])
  } catch (error) {
    if (!res.headersSent) send({ message: error.message }, 500)
  }
})
await new Promise(resolve => service.listen(39264, '127.0.0.1', resolve))
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', '39263', '-H', '127.0.0.1'], {
  env: { ...process.env, WORKOS_API_HOSTNAME: '127.0.0.1', WORKOS_API_PORT: '39264', WORKOS_API_HTTPS: 'false' },
  stdio: ['ignore', 'inherit', 'inherit'],
})
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-popup-blocking',
  '--remote-debugging-port=0', '--window-size=1440,900', '--user-data-dir=' + profile, 'about:blank',
], { stdio: 'ignore' })
const sockets = []
const tabs = []
async function waitFor(fn, label, ms = 13000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value } catch (e) { last = e }
    await sleep(70)
  }
  throw new Error('Timeout ' + label + (last ? ': ' + last.message : ''))
}
const init = `
window.smoke = { offset: 0, bytes: 0, faults: [], aborted: [] };
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + smoke.offset;
const realStart = MediaRecorder.prototype.start;
MediaRecorder.prototype.start = function(...args) {
  smoke.recorder = this;
  smoke.startedAt = performance.now();
  smoke.bytes = 0;
  this.addEventListener('dataavailable', event => { smoke.bytes += event.data.size; });
  return realStart.apply(this, args);
};
const realPut = IDBObjectStore.prototype.put;
const realDelete = IDBObjectStore.prototype.delete;
const realGetAll = IDBObjectStore.prototype.getAll;
const stalled = new WeakSet();
function hold(tx, kind, store) {
  if (stalled.has(tx)) return;
  stalled.add(tx);
  smoke.faults.push(kind);
  let holding = true;
  smoke.release = () => { holding = false; };
  tx.addEventListener('abort', () => { holding = false; smoke.aborted.push(kind); });
  const next = () => {
    if (!holding) return;
    try {
      const request = store.get('__browser_keepalive__');
      request.onsuccess = next;
      request.onerror = () => {};
    } catch {}
  };
  next();
}
IDBObjectStore.prototype.put = function(value, ...args) {
  const fault = smoke.fault;
  const matches = fault && (
    fault.kind === 'queue' && this.name === 'chunks' ||
    fault.kind === 'marker' && this.name === 'sessions' && value?.cleanupOnly
  );
  if (matches) { smoke.fault = null; hold(this.transaction, fault.kind, this); }
  return realPut.call(this, value, ...args);
};
IDBObjectStore.prototype.delete = function(...args) {
  const fault = smoke.fault;
  if (fault?.kind === 'delete' && this.name === 'sessions' && (!fault.id || fault.id === args[0])) {
    smoke.fault = null;
    hold(this.transaction, 'delete', this);
  }
  return realDelete.apply(this, args);
};
const delayedReads = new WeakSet();
const complete = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
  ...complete,
  set(callback) {
    if (delayedReads.has(this)) {
      complete.set.call(this, event => {
        smoke.releaseRead = () => callback(event);
        smoke.readHeld = true;
      });
    } else complete.set.call(this, callback);
  }
});
IDBObjectStore.prototype.getAll = function(...args) {
  if (smoke.holdRead === this.name) {
    smoke.holdRead = null;
    delayedReads.add(this.transaction);
    const callback = complete.get.call(this.transaction);
    if (callback) complete.set.call(this.transaction, event => {
      smoke.releaseRead = () => callback(event);
      smoke.readHeld = true;
    });
  }
  return realGetAll.apply(this, args);
};
`
let browser, a, b, port
async function connect(endpoint, isBrowser = false) {
  const socket = new WebSocket(endpoint)
  sockets.push(socket)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  const pending = new Map()
  let requestIndex = 0
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++requestIndex
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(method + ' timeout')) }, 17000)
      pending.set(id, { resolve, reject, timer })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }
  socket.addEventListener('message', async ({ data }) => {
    const message = JSON.parse(data)
    if (message.id) {
      const p = pending.get(message.id)
      if (!p) return
      pending.delete(message.id)
      clearTimeout(p.timer)
      message.error ? p.reject(new Error(message.error.message)) : p.resolve(message.result)
      return
    }
    try {
      if (message.method === 'Page.javascriptDialogOpening') await send('Page.handleJavaScriptDialog', { accept: true })
      if (message.method !== 'Fetch.requestPaused') return
      const { requestId, request } = message.params
      const respond = (data, status = 200) => send('Fetch.fulfillRequest', {
        requestId, responseCode: status, responseHeaders: [{ name: 'content-type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify(data)).toString('base64'),
      })
      if (request.method === 'POST' && request.url === app + '/api/transcripts') {
        calls.create++
        const data = JSON.parse(request.postData)
        creationBodies.push(data)
        if (createRefusals) { createRefusals--; await respond({ error: 'Synthetic create refusal' }, 400); return }
        const intent = data.upload_intent_id ?? 'file-' + calls.create
        await sleep(createMs)
        const prior = rows.get(intent)
        const row = prior ?? { id: String(rows.size + 1), user_id: owner, upload_intent_id: intent, project_id: data.project_id ?? null, title: data.title, status: 'created', source_object_key: null }
        rows.set(intent, row)
        await respond({
          transcript: row, storagePath: owner + '/' + row.id + '/' + data.filename,
          sourceObjectKey: row.source_object_key, deduped: Boolean(prior),
        })
      } else if (request.method === 'POST' && request.url.endsWith('/delete')) {
        calls.delete++; await sleep(deleteMs)
        deleteCompleted++; await respond({ deleted: true })
      } else if (request.method === 'POST' && request.url.endsWith('/start')) {
        calls.start++
        const mode = startMode
        await sleep(startMs)
        if (mode === 'unknown') await send('Fetch.failRequest', { requestId, errorReason: 'ConnectionClosed' })
        else if (mode === 'refused') await respond({ error: 'Synthetic start refusal' }, 503)
        else await respond({ jobId: 'job-' + calls.start })
      } else if (request.method === 'DELETE') await respond({ deleted: true })
      else await send('Fetch.continueRequest', { requestId })
    } catch (error) {
      if (!/Invalid InterceptionId|Invalid state|Target closed/.test(error.message)) console.error('request fixture', error.message)
    }
  })
  if (isBrowser) return { send }
  const evaluate = async expression => {
    const value = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description ?? value.exceptionDetails.text)
    return value.result.value
  }
  const call = (fn, ...args) => evaluate('(' + fn + ')(...' + JSON.stringify(args) + ')')
  const has = text => call(text => document.body.innerText.includes(text), text)
  const show = text => waitFor(() => has(text), text)
  const button = (label, enabled = true) => call((label, enabled) => {
    const b = [...document.querySelectorAll('button,[role="tab"]')].find(b =>
      (b.textContent.trim() === label || b.getAttribute('aria-label') === label) &&
      b.getClientRects().length && (!enabled || !b.disabled))
    return b ? { disabled: b.disabled } : null
  }, label, enabled)
  const click = async label => {
    await waitFor(() => button(label), 'button ' + label)
    await call(label => {
      const b = [...document.querySelectorAll('button,[role="tab"]')].find(b =>
        (b.textContent.trim() === label || b.getAttribute('aria-label') === label) &&
        b.getClientRects().length && !b.disabled)
      if (b.getAttribute('role') === 'tab') {
        b.focus()
        b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      } else b.click()
    }, label)
  }
  const go = async path => {
    await send('Page.navigate', { url: app + path })
    await waitFor(() => button('Open capture modal'), 'app shell')
  }
  await send('Page.enable')
  await send('Network.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: app + '/api/transcripts*' }] })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: init })
  const tab = { send, evaluate, call, has, show, button, click, go }
  tabs.push(tab)
  return tab
}
async function database(tab, action, args = {}) {
  return tab.call(async (action, args) => {
    const get = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })
    const db = await get(indexedDB.open('olivetti-recording'))
    try {
      if (!db.objectStoreNames.contains('sessions')) return []
      const write = action === 'seed' || action === 'remove'
      const tx = db.transaction(['sessions', 'chunks'], write ? 'readwrite' : 'readonly')
      const sessions = tx.objectStore('sessions')
      const chunks = tx.objectStore('chunks')
      if (action === 'list') return await get(sessions.getAll())
      if (action === 'template') {
        const [row] = await get(sessions.getAll())
        const blobs = await get(chunks.getAll(IDBKeyRange.bound([row.sessionId, 0], [row.sessionId, Number.MAX_SAFE_INTEGER])))
        return {
          row, chunks: await Promise.all(blobs.map(async b =>
            btoa(String.fromCharCode(...new Uint8Array(await b.arrayBuffer()))))),
        }
      }
      for (const [index, spec] of (args.specs ?? [{ id: args.id }]).entries()) {
        if (action === 'remove') {
          sessions.delete(spec.id)
          chunks.delete(IDBKeyRange.bound([spec.id, 0], [spec.id, Number.MAX_SAFE_INTEGER]))
          continue
        }
        let blobs = args.template.chunks.map(s => new Blob([Uint8Array.from(atob(s), c => c.charCodeAt(0))], { type: 'audio/webm' }))
        if (spec.large) blobs = [new Blob([...blobs, new Uint8Array(6 * 1024 * 1024)], { type: 'audio/webm' })]
        const at = Date.now() - (spec.expired ? 8 * 86400000 : 60000) + index
        sessions.put({
          ...args.template.row, sessionId: spec.id, uploadIntentId: spec.legacy ? null : 'intent-' + spec.id,
          title: spec.id, userId: args.owner, createdAt: at, startedAt: at, lastChunkReceivedAt: at,
          cleanupOnly: spec.marked ? 'saved_status_unknown' : undefined,
          bytesSoFar: blobs.reduce((sum, b) => sum + b.size, 0), lastChunkSeq: blobs.length - 1,
        })
        blobs.forEach((blob, index) => chunks.put(blob, [spec.id, index]))
      }
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = reject })
    } finally { db.close() }
  }, action, args)
}
const presence = tab => tab.evaluate("JSON.parse(localStorage.getItem('olivetti:recording:presence') ?? 'null')")
const locks = tab => tab.evaluate("navigator.locks.query().then(s => s.held.map(l => l.name))")
async function capture(tab, { early = false, engine } = {}) {
  if (engine) await tab.call(engine => localStorage.setItem('capture.transcriptionOptions', JSON.stringify({
    engine, language: 'en', detect_speakers: true, keep_filler_words: false, mask_profanity: false,
  })), engine)
  await tab.click('Open capture modal')
  await tab.click('Record Audio')
  await tab.click('Start Recording')
  await waitFor(() => tab.evaluate("location.pathname === '/recording/new' && smoke.recorder?.state === 'recording'"), 'recording started')
  if (!early) await waitFor(() => tab.button('Stop & transcribe'), 'minimum floor')
}
async function discard(tab) {
  await tab.click('Discard')
  await tab.show('Discard this recording?')
  await tab.evaluate("[...document.querySelectorAll('[role=alertdialog] button')].find(b => b.textContent.trim() === 'Discard').click()")
}
async function setAccount(tab, id) {
  await tab.call(id => { document.cookie = 'olivetti-account=' + id + '; path=/'; window.dispatchEvent(new Event('focus')) }, id)
}
async function shot(tab, name) {
  const dir = process.env.SCREENSHOT_DIR
  if (!dir) return
  const data = await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(join(dir, name + '.png'), Buffer.from(data.data, 'base64'))
}
const noUnloadGuard = tab => tab.evaluate("dispatchEvent(new Event('beforeunload', {cancelable:true}))")
const noRows = tab => waitFor(async () => (await database(tab, 'list')).length === 0, 'local rows cleaned')
const selected = (tab, title) => waitFor(() => tab.call(title =>
  document.querySelector('[data-testid="recovery-modal"] input')?.value === title, title), 'recovery ' + title)
const disabledCancel = tab => waitFor(async () => (await tab.button('Cancel upload', false))?.disabled === true, 'disabled Cancel')
let template
try {
  port = await waitFor(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0], 'Chrome port')
  const info = path => fetch('http://127.0.0.1:' + port + path).then(r => r.json())
  await waitFor(() => fetch(app).then(r => r.status < 500), 'Next server')
  const version = await info('/json/version')
  report.browser = version.Browser
  browser = await connect(version.webSocketDebuggerUrl, true)
  a = await connect((await info('/json/list')).find(p => p.type === 'page').webSocketDebuggerUrl)
  await browser.send('Browser.grantPermissions', { origin: app, permissions: ['audioCapture'] })
  await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
  for (const [name, value, httpOnly] of [['wos-session', cookie, true], ['olivetti-account', owner, false]]) {
    assert.equal((await a.send('Network.setCookie', { name, value, url: app, httpOnly })).success, true)
  }
  // Recording cases passed in browser-3; this run isolates file fixtures.
  // New production file controls. All remote services remain controlled stand-ins.
  tusWorks = true
  const pickFile = (tab, size, reuse = false) => tab.call((size, reuse) => {
    if (!reuse) smoke.selectedFile = new File([new Uint8Array(size)], 'file-ui.webm', { type: 'audio/webm' })
    const input = document.querySelector('input[type=file]')
    const data = new DataTransfer(); data.items.add(smoke.selectedFile)
    input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true }))
  }, size, reuse)
  const inputDisabled = tab => tab.evaluate("document.getElementById('capture-title-input')?.disabled ?? [...document.querySelectorAll('input')].find(i=>i.placeholder?.includes('title'))?.disabled")
  const title = tab => tab.evaluate("document.querySelector('[role=dialog] input[type=text]')?.disabled")
  const escape = tab => tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  const outside = async tab => {
    await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 8, y: 8, button: 'left', clickCount: 1 })
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 8, y: 8, button: 'left', clickCount: 1 })
  }
  await a.go('/transcripts'); await a.click('Open capture modal'); await a.click('Upload Audio')
  createRefusals = 1
  await pickFile(a, 64)
  await a.click('Begin Transcription'); await a.show('Synthetic create refusal')
  assert.equal(await title(a), false)
  assert.equal(await noUnloadGuard(a), false)
  await escape(a); await outside(a)
  assert.ok(await a.button('Retry upload'))
  await shot(a, 'file-create-refused-editable')
  await a.click('Close')
  assert.equal(await noUnloadGuard(a), true)
  result('fileCreateRefusalAndDismissal', { editable: true, escapeOutsideBlocked: true, xAbandons: true, unloadRetainedUntilX: true })

  await a.click('Open capture modal'); await pickFile(a, 64)
  singleFailures = 1
  await a.click('Begin Transcription'); await a.show('Synthetic transfer failure')
  assert.equal(await title(a), true)
  assert.equal(await noUnloadGuard(a), false)
  const deletedBeforeReplace = calls.delete
  await pickFile(a, 128)
  await waitFor(() => calls.delete > deletedBeforeReplace, 'replacement cleanup')
  assert.equal(await title(a), false)
  assert.equal(await noUnloadGuard(a), true)
  result('fileReplacement', { priorRowCleanup: true, fieldsEditable: true, unloadReleased: true })

  // Small PUT, link and start cannot be canceled. X and outside are also blocked.
  transferMs = 850; linkMs = 700; startMs = 800
  await a.click('Begin Transcription'); await a.show('This transfer must finish')
  await disabledCancel(a); assert.equal((await a.button('Close', false)).disabled, true)
  await escape(a); await outside(a)
  await a.show('Saving audio to the transcript'); await disabledCancel(a)
  await a.show('Starting transcription'); await disabledCancel(a)
  await waitFor(async () => !(await a.button('Cancel upload', false)) && await a.button('Open capture modal'), 'file success close')
  assert.equal(await noUnloadGuard(a), true)
  result('fileNoncancelablePhases', { phases: ['single PUT', 'link', 'start'], nativeUnloadProtected: true, successReleases: true })
  transferMs = linkMs = startMs = 0

  await a.click('Open capture modal'); await pickFile(a, 8 * 1024 * 1024)
  tusPatchMs = 8000
  const beforeOffline = { ...calls }
  await a.click('Begin Transcription')
  await waitFor(() => calls.tusPatch > beforeOffline.tusPatch, 'accepted TUS PATCH')
  await a.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await a.show('You’re offline. Reconnect to retry the upload.')
  await waitFor(async () => (await a.button('Retry upload', false))?.disabled, 'offline Retry disabled')
  assert.equal(await noUnloadGuard(a), false)
  assert.equal(await title(a), true)
  assert.equal(calls.link, beforeOffline.link); assert.equal(calls.start, beforeOffline.start)
  await shot(a, 'file-offline-retained')
  await a.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await waitFor(() => a.button('Retry upload'), 'online enables explicit Retry')
  const onlineCalls = { ...calls }; await sleep(900); assert.deepEqual(calls, onlineCalls)
  tusPatchMs = 0
  await a.click('Retry upload')
  await waitFor(() => calls.start > beforeOffline.start, 'resumed file start')
  await waitFor(async () => !(await a.button('Cancel upload', false)), 'resumed modal close')
  assert.equal(calls.create, beforeOffline.create + 1)
  assert.equal(calls.tus, beforeOffline.tus + 1)
  assert.ok(calls.tusHead > beforeOffline.tusHead)
  assert.equal(await noUnloadGuard(a), true)
  result('fileOfflineExplicitTusRetry', { realInstalledClient: true, realChromeOfflineEvent: true, noAutomaticResume: true, sameCreateAndURL: true, headCompletionInfoChecked: true })

  await a.click('Open capture modal'); await pickFile(a, 8 * 1024 * 1024)
  tusPatchMs = 8000; deleteMs = 4500
  let before = { ...calls }
  await a.click('Begin Transcription'); await waitFor(() => calls.tusPatch > before.tusPatch, 'cancelable TUS')
  await a.click('Cancel upload')
  await waitFor(() => a.button('Begin Transcription'), 'immediate editable resubmit')
  assert.equal(await title(a), false)
  assert.equal(await noUnloadGuard(a), true)
  const firstIntent = creationBodies.at(-1).upload_intent_id
  const completedBeforeResubmit = deleteCompleted
  await waitFor(() => calls.delete > before.delete, 'old delete still pending')
  tusPatchMs = 0
  await a.click('Begin Transcription')
  await waitFor(() => creationBodies.at(-1).upload_intent_id !== firstIntent, 'new intent same File')
  assert.notEqual(creationBodies.at(-1).upload_intent_id, firstIntent)
  await waitFor(() => calls.start > before.start, 'same File resubmitted independently')
  await waitFor(async () => !(await a.button('Cancel upload', false)), 'resubmit close')
  assert.equal(deleteCompleted, completedBeforeResubmit)
  result('fileCancelImmediateSameFile', { newIntent: true, oldDeletePendingAtResubmit: true, editableImmediately: true, success: true })
  deleteMs = 0

  report.passed = true
  console.log('ALL SCENARIOS PASSED')
} catch (error) {
  report.passed = false
  report.error = error.message
  console.error(error)
  for (const [name, tab] of Object.entries({ a, b })) {
    if (tab) console.error(name, await tab.evaluate('location.href + "\\n" + document.body.innerText.slice(-4000)').catch(() => 'tab unavailable'))
  }
  process.exitCode = 1
} finally {
  await writeFile('../browser-stage2-results.json', JSON.stringify(report, null, 2))
  for (const socket of sockets) socket.close()
  chrome.kill(); server.kill()
  service.closeAllConnections(); service.close()
  await sleep(350)
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
