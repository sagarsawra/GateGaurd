import { dataDir } from '../server/src/config/env.js'
import { credentials } from '../server/src/storage/seed.js'
import { clientToken } from '../server/src/services/auth.js'

// stdout is for piping to a local client. Never send JWTs to an application log.
process.stdout.write(clientToken((await credentials(dataDir)).jwt, 'demo-client'))
