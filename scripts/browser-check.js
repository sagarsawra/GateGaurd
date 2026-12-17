// Optional smoke check against a running local development stack. Uses only Node and Chrome.
import { spawn } from 'node:child_process'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { root, dataDir, clientPort } from '../server/src/config/env.js'

const logins = JSON.parse(await readFile(join(dataDir, 'demo.local'), 'utf8'))
const profile = await mkdtemp(join(root, '.tmp-browser-'))
const chrome = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome')
const browser = spawn(chrome, ['--headless=new', '--disable-background-networking', '--no-first-run',
  '--no-default-browser-check', '--disable-sync', '--user-data-dir=' + profile,
  '--remote-debugging-port=0', '--window-size=1440,1000', 'about:blank'], { windowsHide: true, stdio: 'ignore' })
let launchError
browser.on('error', err => { launchError = err })
let socket, seq = 0
const pending = new Map()
const errors = []
function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => reject(new Error('Timeout in ' + method)), 12000)
    pending.set(id, data => {
      clearTimeout(timer)
      if (data.error) reject(new Error(data.error.message))
      else resolve(data.result)
    })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression) {
  const data = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (data.exceptionDetails) throw new Error(data.exceptionDetails.exception.description)
  return data.result.value
}
async function wait(expression, label = 'element') {
  for (let i = 0; i < 100; i++) {
    if (await evaluate('Boolean(' + expression + ')')) return
    await sleep(120)
  }
  throw new Error('Timed out waiting for ' + label + '. Page begins with ' +
    (await evaluate('document.body.innerText.slice(0,350)')))
}
async function screen(name) {
  if (!process.argv.includes('--screenshots')) return
  await sleep(350)
  const result = await call('Page.captureScreenshot')
  await writeFile(join(root, '.tmp-' + name + '.png'), Buffer.from(result.data, 'base64'))
}
const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()')
const text = label => wait('document.body.innerText.includes(' + JSON.stringify(label) + ')', label)
async function navigate(path) {
  const title = await evaluate('document.querySelector(\'nav a[href="' + path + '"]\').title')
  await click('nav a[href="' + path + '"]')
  await wait('location.pathname === ' + JSON.stringify(path) +
    ' && document.querySelector("h1")?.innerText === ' + JSON.stringify(title), path)
  console.log('Checked', path, await evaluate('document.querySelector("h1").innerText'))
}
async function login(name) {
  await wait('document.querySelector("input[name=password]")', 'login form')
  await evaluate('document.querySelector("[name=username]").value=' + JSON.stringify(name) +
    ';document.querySelector("[name=password]").value=' + JSON.stringify(logins[name]) + ';document.querySelector("form").requestSubmit()')
  await text('Total requests')
  await text('Live')
}
async function mobile(enabled) {
  await call('Emulation.setDeviceMetricsOverride', { width: enabled ? 390 : 1440,
    height: enabled ? 844 : 1000, deviceScaleFactor: 1, mobile: enabled })
  await sleep(250)
  assert.equal(await evaluate('document.body.scrollWidth <= window.innerWidth'), true)
}
try {
  let port
  for (let i = 0; i < 100 && !port; i++) {
    if (launchError) throw launchError
    try { port = parseInt(await readFile(join(profile, 'DevToolsActivePort'), 'utf8')) } catch { await sleep(100) }
  }
  assert.ok(port, 'Chrome did not create its debugging port')
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.onmessage = event => {
    const data = JSON.parse(event.data)
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception.description)
    if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error')
      errors.push(data.params.args[0]?.value)
    pending.get(data.id)?.(data)
    pending.delete(data.id)
  }
  await call('Runtime.enable')
  await call('Page.enable')
  await call('Page.navigate', { url: 'http://localhost:' + clientPort })
  await text('Sign in to GateGuard')
  await mobile(false)
  await screen('login')
  await login('admin')
  await screen('overview')
  await mobile(true)
  await screen('mobile')
  await mobile(false)
  await navigate('/routes')
  await click('button.primary')
  await wait('document.querySelector("dialog[open]")', 'route editor')
  await click('dialog button[aria-label=Close]')
  for (const path of ['/upstreams','/limits','/circuits','/settings']) await navigate(path)
  await click('button[aria-label="Switch theme"]')
  await wait('document.documentElement.dataset.theme==="light"', 'light theme')
  await click('button[aria-label="Switch theme"]')
  await navigate('/playground')
  await click('button.primary')
  await wait('document.querySelector("pre")?.innerText.includes("items")', 'playground response')
  await navigate('/simulator')
  await evaluate('const input = document.querySelector("input[type=number]"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "42"); input.dispatchEvent(new Event("input", { bubbles: true }))')
  await click('button.primary')
  await text('completed · 42 / 42')
  await screen('simulator')
  await navigate('/logs')
  await wait('document.querySelector("tbody tr")', 'log rows')
  await click('td button')
  await text('Request details')
  await click('dialog button[aria-label=Close]')
  await navigate('/')
  await screen('traffic')
  await click('button[aria-label="Sign out"]')
  await login('viewer')
  assert.equal(await evaluate('document.querySelectorAll("nav a").length'), 7)
  await navigate('/routes')
  assert.equal(await evaluate('document.querySelectorAll(".content button").length'), 0)
  assert.deepEqual(errors, [])
  console.log('Chrome smoke check passed for admin and viewer')
} finally {
  if (errors.length) console.log('Browser errors', errors)
  if (socket?.readyState === 1) await call('Browser.close').catch(() => {})
  socket?.close()
  await sleep(650)
  if (browser.exitCode === null) browser.kill()
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
}
