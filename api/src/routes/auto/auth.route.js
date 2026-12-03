import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import argon2 from 'argon2'
import { query } from '../../config/db.js'
import { validatePassword } from '../../auth/password.js'
import { checkPasswordBreach } from '../../auth/breach.js'
import { issueToken } from '../../auth/session.js'
import { addAuditLog, recordSecurityAlert } from '../../services/audit.service.js'

const router = Router()
function limiter (limit) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    message: { message: 'Too many attempts. Try again in 15 minutes.' }
  })
}

function readEmail (body) {
  return typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
}

router.post('/api/auth/register', limiter(10), async (req, res, next) => {
  const email = readEmail(req.body)
  const { username, password } = req.body || {}
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
      typeof username !== 'string' || !username.trim() || username.trim().length > 100 ||
      typeof password !== 'string' || password.length > 1024) {
    return res.status(400).json({ message: 'Enter a valid username, email and password.' })
  }
  const policy = validatePassword(password)
  if (!policy.valid) return res.status(400).json({ message: policy.message })
  try {
    const { breached } = await checkPasswordBreach(password)
    if (breached) return res.status(400).json({ message: 'Choose a password absent from known breaches.' })
  } catch {
    return res.status(503).json({ message: 'Password security check unavailable. Try again later.' })
  }
  try {
    const hash = await argon2.hash(password, { type: argon2.argon2id })
    const result = await query(
      'INSERT INTO users (username,email,password_hash) VALUES ($1,$2,$3) RETURNING id,username,email,role,created_at',
      [username.trim(), email, hash]
    )
    const newUser = result.rows[0]
    addAuditLog('USER_REGISTER', { userId: newUser.id, email: newUser.email })
    return res.status(201).json({ user: newUser })
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ message: 'Username or email already exists.' })
    next(err)
  }
})

router.post('/api/auth/login', limiter(20), async (req, res, next) => {
  const email = readEmail(req.body)
  const password = req.body?.password
  if (!email || typeof password !== 'string' || !password || password.length > 1024) {
    return res.status(400).json({ message: 'Enter your email and password.' })
  }
  try {
    const { rows } = await query('SELECT id,username,email,password_hash,role,two_factor_enabled FROM users WHERE email=$1', [email])
    const user = rows[0]
    if (!user || !await argon2.verify(user.password_hash, password)) {
      const io = req.app.get('io')
      recordSecurityAlert(user?.id || 'unknown', 'failed_login', { email }, io)
      return res.status(401).json({ message: 'Invalid email or password.' })
    }
    if (user.two_factor_enabled) return res.status(403).json({ message: 'Two-factor authentication is required.' })
    const { id, username, email: address, role } = user
    addAuditLog('USER_LOGIN', { userId: id, email: address })
    return res.json({ token: issueToken(user), user: { id, username, email: address, role } })
  } catch (err) {
    next(err)
  }
})

export default router