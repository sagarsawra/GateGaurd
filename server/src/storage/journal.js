import { appendFile, readFile, rename, unlink, stat } from 'node:fs/promises'
import { join } from 'node:path'

const maxBytes = 512 * 1024
async function optional(action) {
  try { return await action() } catch (err) { if (err.code !== 'ENOENT') throw err }
}

// Fixed circular buffer, returned newest first.
export class Ring {
  constructor(size) { this.size = size; this.items = []; this.index = 0 }
  push(item) {
    this.items[this.index] = item
    this.index = (this.index + 1) % this.size
  }
  list() {
    return this.items.slice(this.index).concat(this.items.slice(0, this.index)).reverse()
  }
}

export async function journal(dir, name, retention, capacity) {
  const file = i => join(dir, name + '.' + i + '.jsonl')
  const memory = new Ring(capacity)
  let bytes = (await optional(() => stat(file(0))))?.size || 0
  const trim = async () => {
    for (let i = retention; i < 10; i++) await optional(() => unlink(file(i)))
  }
  await trim()
  for (let i = retention - 1; i >= 0; i--) {
    const raw = await optional(() => readFile(file(i), 'utf8'))
    for (const line of raw?.split('\n') || []) {
      if (!line) continue
      try {
        const entry = JSON.parse(line)
        if (Number.isFinite(Date.parse(entry.timestamp)) &&
            (name === 'events' ? typeof entry.type === 'string' : typeof entry.id === 'string' &&
             typeof entry.path === 'string' && Number.isInteger(entry.status))) memory.push(entry)
      } catch { /* Skip malformed or interrupted lines. */ }
    }
  }
  let pending = []
  let writing
  let dropped = 0
  async function drain() {
    while (pending.length) {
      const batch = pending.splice(0, 50)
      try {
        const text = batch.join('')
        const length = Buffer.byteLength(text)
        if (bytes + length > maxBytes) {
          await optional(() => unlink(file(retention - 1)))
          for (let i = retention - 2; i >= 0; i--) await optional(() => rename(file(i), file(i + 1)))
          bytes = 0
        }
        await appendFile(file(0), text, { mode: 0o600 })
        bytes += length
      } catch {
        dropped += batch.length
        console.error('GateGuard could not persist a batch of', name)
      }
    }
  }
  function flush() {
    if (!writing) writing = drain().finally(() => { writing = null; if (pending.length) flush() })
    return writing
  }
  return {
    list: () => memory.list(),
    get dropped() { return dropped },
    async retain(count) {
      if (count === retention) return
      await flush()
      retention = count
      await trim()
    },
    add(entry) {
      memory.push(entry)
      if (pending.length >= 2000) { dropped++; return }
      pending.push(JSON.stringify(entry) + '\n')
      flush()
    },
    flush
  }
}
