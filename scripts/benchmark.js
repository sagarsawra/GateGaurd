import { cpus, platform, release, totalmem } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { root } from '../server/src/config/env.js'
import { credentials } from '../server/src/storage/seed.js'
import { startGateway } from '../server/src/index.js'
import { startMocks } from '../mock-services/src/app.js'

const dir = await mkdtemp(join(root, '.test-benchmark-'))
let mocks, gateway
try {
  mocks = await startMocks([0,0,0], (await credentials(dir)).mock)
  gateway = await startGateway(0, { dir, ports: mocks.ports })
  const { config, simulator, refreshLimits } = gateway.runtime
  console.log(JSON.stringify({ platform: platform(), release: release(), cpu: cpus()[0].model,
    logicalCPUs: cpus().length, memoryGiB: Math.round(totalmem()/2**30), node: process.version }))
  for (const limited of [false, true]) {
    await config.update(data => Object.assign(data.rate, { enabled: limited, algorithm: 'sliding', limit: 25, windowMs: 60000 }))
    refreshLimits()
    simulator.start({ method: 'GET', routeId: 'products', total: limited ? 100 : 300, concurrency: 10, delayMs: 0 })
    await simulator.done
    const result = simulator.status()
    const expected = limited ? 75 : 0
    const accuracy = (1 - Math.abs(result.blocked - expected) / result.total) * 100
    console.log(JSON.stringify({ ...result, limited, expectedBlocked: expected, decisionAccuracyPct: accuracy,
      errorRatePct: 100 * (result.failed + result.blocked) / result.total }, null, 2))
    if (result.failed || result.blocked !== expected || result.completed !== result.total || result.elapsed >= 60000)
      process.exitCode = 1
  }
} finally {
  await gateway?.close()
  await mocks?.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
