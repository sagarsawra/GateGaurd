import { dataDir, mockPorts } from '../server/src/config/env.js'
import { credentials, seedUsers } from '../server/src/storage/seed.js'
import { openConfig } from '../server/src/storage/files.js'
import { defaults, validateConfig } from '../server/src/config/schema.js'

await credentials(dataDir)
await seedUsers(dataDir)
await openConfig(dataDir, () => defaults(mockPorts), config => validateConfig(config, mockPorts))
console.log('GateGuard initialized. Local usernames and passwords are in server/data/demo.local.')
