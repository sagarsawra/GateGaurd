import bcrypt from 'bcryptjs'
import { randomBytes } from 'node:crypto'
import { load } from './files.js'
import { requireCondition } from '../utils/validate.js'

const random = size => randomBytes(size).toString('base64url')
export async function credentials(dir) {
  const generated = await load(dir, 'secrets.json',
    () => ({ jwt: random(48), mock: random(48) }),
    value => requireCondition([value.jwt, value.mock].every(s => typeof s === 'string' && s.length >= 32)))
  const secrets = { jwt: process.env.JWT_SECRET || generated.jwt, mock: process.env.MOCK_SECRET || generated.mock }
  requireCondition([secrets.jwt, secrets.mock].every(s => /^[\w.-]{32,256}$/.test(s)) &&
    secrets.jwt !== secrets.mock, 'Use distinct secrets of at least 32 URL-safe characters')
  return secrets
}

export async function seedUsers(dir) {
  return load(dir, 'users.json', async () => {
    const demo = await load(dir, 'demo.local', () => ({ admin: random(10), viewer: random(10) }),
      data => requireCondition([data.admin, data.viewer].every(s => typeof s === 'string' && s.length >= 12)))
    return Promise.all(['admin', 'viewer'].map(async username => ({
      username, role: username.toUpperCase(), hash: await bcrypt.hash(demo[username], 10)
    })))
  }, users => requireCondition(Array.isArray(users) && users.length === 2 &&
    ['admin', 'viewer'].every(name => users.some(u => u.username === name &&
      u.role === name.toUpperCase() && /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(u.hash)))))
}
