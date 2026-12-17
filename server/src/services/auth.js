import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import { SlidingWindow } from '../algorithms/limits.js'
import { fields, requireCondition } from '../utils/validate.js'

const issuer = 'GateGuard'
const cookie = 'gg_session'
const cookieOptions = { sameSite: 'strict', httpOnly: true, path: '/' }
const sessionSeconds = 2 * 60 * 60

export function clientToken(secret, subject) {
  return jwt.sign({}, secret, { subject, algorithm: 'HS256', issuer, audience: 'gateway', expiresIn: '1h' })
}

export function createAuth(users, secret, event) {
  const loginAttempts = new SlidingWindow({ limit: 10, windowMs: 60000 })
  function verify(token, audience) {
    try {
      const claims = jwt.verify(token, secret, { algorithms: ['HS256'], issuer, audience })
      if (Number.isInteger(claims.exp) && typeof claims.sub === 'string' && /^[a-z0-9_-]{1,48}$/i.test(claims.sub)) return claims
    } catch { /* Untrusted input */ }
    return null
  }
  function session(req) {
    const token = req.headers.cookie?.match(/(?:^|;\s*)gg_session=([^;]+)/)?.[1]
    const claims = verify(token, 'dashboard')
    const user = users.find(u => u.username === claims?.sub)
    return user && { username: user.username, role: user.role, exp: claims.exp }
  }
  return {
    async login(req, res) {
      const attempt = loginAttempts.consume(req.socket.remoteAddress)
      if (!attempt.allowed) res.set('Retry-After', String(attempt.retryAfter))
      requireCondition(attempt.allowed, 'Too many login attempts. Try again shortly.', 429)
      fields(req.body, ['username', 'password'])
      const { username, password } = req.body
      requireCondition(typeof username === 'string' && username.length <= 64 &&
        typeof password === 'string' && Buffer.byteLength(password) <= 72, 'Invalid login')
      const user = users.find(u => u.username === username)
      const valid = await bcrypt.compare(password, user?.hash || users[0].hash)
      if (!user || !valid) {
        event({ type: 'login_failed' })
        requireCondition(false, 'Incorrect username or password', 401)
      }
      const token = jwt.sign({}, secret, { subject: username, algorithm: 'HS256', issuer,
        audience: 'dashboard', expiresIn: sessionSeconds })
      event({ type: 'login', username })
      res.cookie(cookie, token, { ...cookieOptions, maxAge: sessionSeconds * 1000 })
      res.json({ username, role: user.role })
    },
    logout(req, res) {
      res.clearCookie(cookie, cookieOptions)
      res.json({ ok: true })
    },
    authenticate(req, res, next) {
      req.user = session(req)
      requireCondition(req.user, 'Sign in required', 401)
      next()
    },
    admin(req, res, next) {
      requireCondition(req.user.role === 'ADMIN', 'Administrator access required', 403)
      next()
    },
    client(req) {
      if (req.headers.authorization) {
        const token = req.headers.authorization.match(/^Bearer (\S+)$/i)?.[1]
        const claims = verify(token, 'gateway')
        requireCondition(claims, 'Invalid client token', 401)
        return claims.sub
      }
      if (req.get('x-gateguard') === 'dashboard') {
        const user = session(req)
        requireCondition(user, 'Sign in required', 401)
        requireCondition(user.role === 'ADMIN', 'Administrator access required', 403)
        return user.username
      }
      return null
    }
  }
}
