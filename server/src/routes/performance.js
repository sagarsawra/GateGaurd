import { fields, requireCondition } from '../utils/validate.js'

export function performanceRoutes(router, runtime, save) {
  const { cache, config, connections, history, lab } = runtime
  router.get('/cache/stats', (req,res) => res.json(cache.stats()))
  router.get('/cache/entries', (req,res) => res.json(cache.entries()))
  router.delete('/cache/entries/:id', (req,res) => {
    const key = cache.store.ids.get(req.params.id)
    requireCondition(key && cache.store.delete(key), 'Entry no longer present', 404)
    res.json({ ok: true })
  })
  router.delete('/cache/routes/:id', (req,res) => {
    requireCondition(cache.routes.has(req.params.id), 'Route not found', 404)
    cache.invalidateRoute(req.params.id)
    res.json({ ok: true })
  })
  router.delete('/cache', (req,res) => { cache.clear(); res.json({ ok: true }) })
  for (const [path, section] of [['/cache/settings','cache'], ['/performance/connections/settings','connections']]) {
    router.get(path, (req,res) => res.json(config.value[section]))
    router.put(path, (req,res) => save(res, section, data => {
      fields(req.body, Object.keys(data[section]))
      Object.assign(data[section], req.body)
      return data[section]
    }))
  }
  const policyFor = (data, pool) => {
    const policy = data.balancers.find(item => item.pool === pool)
    requireCondition(policy, 'Unknown pool', 404)
    return policy
  }
  router.get('/load-balancers', (req,res) => res.json(config.value.balancers))
  router.get('/load-balancers/:pool', (req,res) => res.json(policyFor(config.value, req.params.pool)))
  router.put('/load-balancers/:pool', (req,res) => save(res, 'balancers', data => {
    fields(req.body, ['strategy','virtualNodes','weights'])
    const { weights = {}, ...settings } = req.body
    const policy = policyFor(data, req.params.pool)
    const members = data.upstreams.filter(n => n.pool === policy.pool)
    fields(weights, members.map(n => n.id))
    for (const n of members) if (Object.hasOwn(weights,n.id)) n.weight = weights[n.id]
    return Object.assign(policy, settings)
  }))
  router.get('/performance/metrics', (req,res) => res.json(runtime.snapshot().performance))
  router.get('/performance/history', (req,res) => res.json(history.list().reverse()))
  router.get('/performance/connections', (req,res) => res.json(connections.stats()))
  router.get('/benchmarks', (req,res) => res.json(lab.history))
  router.get('/benchmarks/results', (req,res) => res.json(lab.history[0] ?? null))
  router.get('/benchmarks/status', (req,res) => res.json(lab.status))
  router.post('/benchmarks/start', async (req,res) => res.status(202).json(await lab.start(req.body)))
  router.post('/benchmarks/stop', async (req,res) => {
    fields(req.body ?? {}, [])
    await lab.stop()
    res.json(lab.status)
  })
}
