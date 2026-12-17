import { Lab, modes } from '../server/src/benchmarks/lab.js'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { root } from '../server/src/config/env.js'

const requested = process.argv[2]
const scenarios = requested === 'all' ? modes : requested === 'balancers' ? ['weighted','least','hash'] : [requested]
const lab = new Lab()
process.once('SIGINT', () => lab.stop())
const results = []
for (const mode of scenarios) {
  await lab.start({ mode, total: ['routing','hash'].includes(mode) ? 1000 : 120 })
  await lab.done
  if (lab.status.state !== 'completed') throw new Error(lab.status.error || lab.status.state)
  const result = lab.history[0]
  results.push(result)
  console.log(mode, result.environment, result.config)
  console.table(result.rows.map(({ label, group, rps, average, p95, p99, upstream, errors, rejected }) =>
    ({ label, group, rps: rps.toFixed(2), average, p95, p99, upstream, errors, rejected })))
  if (result.rows.some(row => row.invalid)) process.exitCode = 1
}
const path = join(root, '.tmp-' + requested + '.json')
await writeFile(path, JSON.stringify(results,null,2))
console.log('All trial measurements saved to', path)
