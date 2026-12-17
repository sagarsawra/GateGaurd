import { Worker } from 'node:worker_threads'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { root } from '../config/env.js'
import { strategies } from '../config/balancers.js'
import { fields, integer, choice, requireCondition } from '../utils/validate.js'

export const modes = ['cache','weighted','least','hash','routing','connections','coalescing']
export function options(input) {
  const defaults = { mode: 'cache', total: 120, concurrency: 10, delayMs: 0, warmup: 10, repetitions: 3,
    upstreamMs: ['coalescing','least'].includes(input?.mode) ? 25 : 0, strategy: 'ROUND_ROBIN' }
  fields(input, Object.keys(defaults))
  const args = { ...defaults, ...input }
  choice(args.mode, modes, 'scenario')
  choice(args.strategy, strategies, 'strategy')
  integer(args.total, 1, 1000, 'Request count')
  integer(args.concurrency, 1, 20, 'Concurrency')
  integer(args.delayMs, 0, 500, 'Request delay')
  integer(args.upstreamMs, 0, 500, 'Mock delay')
  integer(args.warmup, args.mode === 'cache' ? 1 : 0, 100, 'Warm-up')
  integer(args.repetitions, 1, 5, 'Repetitions')
  if (args.mode === 'hash') args.total = 1000
  if (['hash','routing'].includes(args.mode)) {
    Object.assign(args, { concurrency: 1, delayMs: 0, upstreamMs: 0 })
  }
  return args
}

export class Lab {
  history = []
  status = { state: 'idle' }
  async start(input) {
    requireCondition(this.status.state !== 'running', 'Benchmark already running', 409)
    const config = options(input)
    this.status = { id: randomUUID(), state: 'running', progress: 0, config, started: Date.now() }
    this.cancelled = false
    this.done = this.execute(config)
    return this.status
  }
  async execute(config) {
    let dir, timer, result
    try {
      dir = await mkdtemp(join(root, '.test-lab-'))
      if (this.cancelled) return
      const worker = this.worker = new Worker(new URL('./worker.js', import.meta.url), { workerData: { config, dir } })
      timer = setTimeout(() => { this.status.error = 'Benchmark exceeded 120 seconds'; worker.terminate() }, 120000)
      await new Promise((resolve,reject) => {
        worker.on('message', data => {
          if (data.result) result = data.result
          if (data.progress !== undefined) this.status.progress = data.progress
        })
        worker.once('error', reject)
        worker.once('exit', resolve)
      })
    } catch (err) {
      console.error('Benchmark worker failed', err.name, err.code ?? '')
    } finally {
      clearTimeout(timer)
      await this.worker?.terminate()
      this.worker = null
      if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => { this.status.error = 'Fixture cleanup failed' })
      if (this.cancelled) this.status.state = 'cancelled'
      else if (!result || this.status.error) {
        this.status.state = 'failed'
        this.status.error ??= 'Local experiment failed'
      } else {
        Object.assign(this.status, { state: 'completed', progress: 100 })
        this.history.unshift({ ...this.status, ...result })
        this.history.length = Math.min(10, this.history.length)
      }
    }
  }
  async stop() {
    if (this.status.state !== 'running') return
    this.cancelled = true
    this.worker?.postMessage('cancel')
    const timer = setTimeout(() => this.worker?.terminate(), 2000)
    await this.done
    clearTimeout(timer)
  }
}
