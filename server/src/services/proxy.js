import http from 'node:http'
import { host } from '../config/env.js'

const privateHeaders = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'authorization', 'cookie',
  'set-cookie', 'forwarded', 'expect', 'x-real-ip', 'x-api-key', 'x-mock-control',
  'x-request-id', 'x-upstream', 'location', 'refresh', 'retry-after'
])
function filterHeaders(headers) {
  const excluded = new Set((headers.connection || '').toLowerCase().split(',').map(s => s.trim()))
  return Object.fromEntries(Object.entries(headers).filter(([key]) =>
    !excluded.has(key) && !privateHeaders.has(key) &&
    !/^(x-forwarded-|x-gateguard|x-ratelimit|access-control-)/.test(key)))
}

// The destination is selected from validated configuration. Never parse a client URL here.
export function forward(req, res, target, path, timeout, onResult) {
  const headers = filterHeaders(req.headers)
  delete headers['content-length']
  if (req.body || req.headers['content-length']) headers['content-length'] = req.body?.length || 0
  const upstream = http.request({ host, port: target.port, method: req.method, path, headers, agent: false })
  let finished = false
  const timer = setTimeout(() => fail(504, 'upstream_timeout'), timeout)

  function finish(outcome, category) {
    if (finished) return false
    finished = true
    clearTimeout(timer)
    res.off('close', abort)
    onResult(outcome, category)
    return true
  }
  function abort() {
    if (finish(null, 'client_abort')) upstream.destroy()
  }
  function fail(status, error) {
    if (!finish(false, error)) return
    upstream.destroy()
    if (res.headersSent) res.destroy()
    else if (!res.destroyed) res.status(status).json({ error })
  }
  res.once('close', abort)
  upstream.on('error', () => fail(502, 'upstream_connection'))
  upstream.on('upgrade', (response, socket) => {
    socket.destroy()
    fail(502, 'upgrade_denied')
  })
  upstream.on('response', response => {
    if (finished) return response.destroy()
    const code = response.statusCode
    if (code >= 300 && code < 400 && code !== 304) {
      response.destroy()
      return fail(502, 'redirect_denied')
    }
    response.on('error', () => fail(502, 'upstream_response'))
    response.once('aborted', () => fail(502, 'upstream_response'))
    response.once('end', () => finish(code < 500, code >= 500 ? 'upstream_5xx' : undefined))
    res.writeHead(code, filterHeaders(response.headers))
    response.pipe(res)
  })
  upstream.end(req.body)
}
