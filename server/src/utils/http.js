import http from 'node:http'
import { host } from '../config/env.js'

export function listen(app, port) {
  const server = http.createServer({ requestTimeout: 30000, headersTimeout: 10000 }, app)
  server.maxConnections = 512
  return new Promise((resolve, reject) => {
    server.once('error', error => reject(error.code === 'EADDRINUSE'
      ? new Error('Port ' + port + ' is busy. Stop the other process or change .env.') : error))
    server.listen(port, host, () => resolve(server))
  })
}

export function closeServer(server) {
  return new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  })
}

export function handleSignals(close) {
  let stopping = false
  async function stop() {
    if (stopping) return
    stopping = true
    await close()
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}
