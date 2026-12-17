import { workerData, parentPort } from 'node:worker_threads'
import { cpus, platform, release, totalmem } from 'node:os'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { hashRun, routingRun } from './algorithmRuns.js'
import { fixture } from './httpRuns.js'
import { summarize } from './measure.js'

const { config, dir } = workerData
const controller = new AbortController()
parentPort.once('message', () => controller.abort())
const { mode, repetitions } = config
const algorithm = ['hash','routing'].includes(mode)
const sizes = mode === 'routing' ? [10,100,1000,10000] : [0]
const trials = []
const started = performance.now()
let local, steps = 0, sent = 0
function tick() {
  const progress = Math.floor(99 * ++steps / (2 * sizes.length * repetitions * (algorithm ? 1 : config.total)))
  if (progress > sent) { parentPort.postMessage({ progress }); sent = progress }
}
try {
  if (!algorithm) local = await fixture(dir, config, controller.signal)
  for (let i = 0; i < repetitions; i++) {
    for (const size of sizes) {
      for (const variant of (i % 2 ? [true,false] : [false,true])) {
        await yieldTurn()
        controller.signal.throwIfAborted()
        const data = mode === 'hash' ? hashRun(config, variant) : mode === 'routing'
          ? routingRun(config, variant, size) : await local.run(variant, i, tick)
        if (algorithm) tick()
        trials.push({ repetition: i+1, ...data })
      }
    }
  }
  parentPort.postMessage({ result: { trials, rows: summarize(trials), elapsedMs: performance.now()-started,
    environment: { node: process.version, os: platform() + ' ' + release(), cpu: cpus()[0].model,
      logicalCPUs: cpus().length, memoryGiB: Math.round(totalmem()/2**30) } } })
} catch (err) {
  if (!controller.signal.aborted) throw err
} finally {
  await local?.close()
  parentPort.close()
}
