import { dataDir, mockPorts } from '../../server/src/config/env.js'
import { credentials } from '../../server/src/storage/seed.js'
import { handleSignals } from '../../server/src/utils/http.js'
import { startMocks } from './app.js'

const mocks = await startMocks(mockPorts, (await credentials(dataDir)).mock)
console.log('GateGuard mock services listening on', mocks.ports)
handleSignals(mocks.close)
