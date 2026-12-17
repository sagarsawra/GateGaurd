import { createServer } from 'vite'
import { join } from 'node:path'
import { root, dataDir, mockPorts, gatewayPort, clientPort } from '../server/src/config/env.js'
import { credentials } from '../server/src/storage/seed.js'
import { startMocks } from '../mock-services/src/app.js'
import { startGateway } from '../server/src/index.js'
import { handleSignals } from '../server/src/utils/http.js'

let mocks, gateway, vite
async function close() {
  await vite?.close()
  await gateway?.close()
  await mocks?.close()
}
try {
  mocks = await startMocks(mockPorts, (await credentials(dataDir)).mock)
  gateway = await startGateway()
  vite = await createServer({ configFile: join(root, 'client/vite.config.js') })
  await vite.listen()
  console.log('GateGuard dashboard  http://localhost:' + clientPort)
  console.log('Gateway              http://localhost:' + gatewayPort)
  console.log('Mock ports           ' + mockPorts.join(', '))
  console.log('Demo logins          server/data/demo.local')
  handleSignals(close)
} catch (error) {
  await close()
  console.error(error.message)
  process.exitCode = 1
}
