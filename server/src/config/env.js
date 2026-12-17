import { resolve } from 'node:path'
import dotenv from 'dotenv'

export const root = resolve(import.meta.dirname, '../../..')
dotenv.config({ path: resolve(root, '.env'), quiet: true })
export const host = '127.0.0.1'
export const dataDir = resolve(root, 'server/data')
export const clientPort = Number(process.env.CLIENT_PORT || 5173)
export const gatewayPort = Number(process.env.GATEWAY_PORT || 5000)
export const mockPorts = (process.env.MOCK_PORTS || '4001,4002,4003').split(',').map(Number)
const ports = [clientPort, gatewayPort, ...mockPorts]
if (ports.length !== 5 || new Set(ports).size !== 5 ||
    ports.some(p => !Number.isInteger(p) || p < 1024 || p > 65535)) {
  throw new Error('Configure five distinct local ports between 1024 and 65535 in .env')
}
export const origins = [clientPort, gatewayPort].flatMap(port =>
  ['localhost', host].map(name => 'http://' + name + ':' + port))
