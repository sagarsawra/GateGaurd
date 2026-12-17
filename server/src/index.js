import { pathToFileURL } from 'node:url'
import { gatewayPort } from './config/env.js'
import { createGateway } from './app.js'
import { listen, closeServer, handleSignals } from './utils/http.js'

export async function startGateway(port = gatewayPort, options) {
  const gateway = await createGateway(options)
  try {
    const server = await listen(gateway.app, port)
    gateway.runtime.simulator.port = server.address().port
    return { ...gateway, port: server.address().port, async close() {
      await closeServer(server)
      await gateway.close()
    } }
  } catch (error) { await gateway.close(); throw error }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const gateway = await startGateway()
  console.log('GateGuard listening on http://localhost:' + gateway.port)
  handleSignals(gateway.close)
}
