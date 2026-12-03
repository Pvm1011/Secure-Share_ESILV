import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import argon2 from 'argon2'
import { query } from '../../config/db.js'
import { validatePassword } from '../../auth/password.js'
import { checkPasswordBreach } from '../../auth/breach.js'
import { randomBytes } from 'node:crypto'
import { newFactor, openFactor, matchingStep, recoveryHash } from '../../auth/totp.js'
import { authenticate, issueToken } from '../../auth/session.js'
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
    const { rows } = await query('SELECT id,username,email,password_hash,role,two_factor_enabled,factor_seed FROM users WHERE email=$1', [email])
    const user = rows[0]
    if (!user || !await argon2.verify(user.password_hash, password)) {
      const io = req.app.get('io')
      recordSecurityAlert(user?.id || 'unknown', 'failed_login', { email }, io)
      return res.status(401).json({ message: 'Invalid email or password.' })
    }
    if (user.two_factor_enabled) {
      const code = req.body.code
      if (!code) return res.status(403).json({ requiresCode: true, message: 'Enter your authenticator code.' })
      let used
      if (typeof code === 'string' && /^[a-f0-9]{32}$/.test(code)) {
        used = await query(
          'UPDATE users SET two_factor_enabled=false, factor_seed=NULL, factor_step=NULL, recovery_hash=NULL WHERE id=$1 AND two_factor_enabled AND recovery_hash=$2',
          [user.id, recoveryHash(code)]
        )
        if (used.rowCount) user.two_factor_enabled = false
      } else {
        const step = user.factor_seed && matchingStep(openFactor(user.factor_seed), code)
        if (step != null) {
          used = await query(
            'UPDATE users SET factor_step=$2 WHERE id=$1 AND two_factor_enabled AND factor_seed=$3 AND factor_step < $2',
            [user.id, step, user.factor_seed]
          )
        }
      }
      if (!used?.rowCount) {
        recordSecurityAlert(user.id, 'failed_login', { email }, req.app.get('io'))
        return res.status(401).json({ message: 'Invalid or already used code.' })
      }
    }
    const { id, username, email: address, role } = user
    addAuditLog('USER_LOGIN', { userId: id, email: address })
    return res.set('Cache-Control', 'no-store').json({ twoFactorEnabled: Boolean(user.two_factor_enabled), token: issueToken(user), user: { id, username, email: address, role } })
  } catch (err) {
    next(err)
  }
})

router.post('/api/auth/2fa/setup', authenticate, limiter(10), async (req, res, next) => {
  try {
    const { rows } = await query('SELECT password_hash FROM users WHERE id=$1 AND NOT two_factor_enabled', [req.user.id])
    const password = req.body?.password
    if (!rows[0] || typeof password !== 'string' || !await argon2.verify(rows[0].password_hash, password)) {
      return res.status(403).json({ message: 'Check your password and enrollment status.' })
    }
    const { key, sealed } = newFactor()
    const result = await query('UPDATE users SET factor_seed=$2 WHERE id=$1 AND NOT two_factor_enabled', [req.user.id, sealed])
    if (!result.rowCount) return res.status(409).json({ message: 'Already enabled.' })
    return res.set('Cache-Control', 'no-store').json({ key })
  } catch (err) {
    next(err)
  }
})

router.post('/api/auth/2fa/confirm', authenticate, limiter(10), async (req, res, next) => {
  try {
    const { rows } = await query('SELECT factor_seed FROM users WHERE id=$1 AND NOT two_factor_enabled', [req.user.id])
    const seed = rows[0]?.factor_seed
    const step = seed && matchingStep(openFactor(seed), req.body?.code)
    if (step == null) return res.status(400).json({ message: 'Check the setup key, current code and phone time.' })
    const recoveryCode = randomBytes(16).toString('hex')
    const result = await query(
      'UPDATE users SET two_factor_enabled=true, factor_step=$2, recovery_hash=$3 WHERE id=$1 AND NOT two_factor_enabled AND factor_seed=$4',
      [req.user.id, step, recoveryHash(recoveryCode), seed]
    )
    if (!result.rowCount) return res.status(409).json({ message: 'Setup changed. Start again.' })
    return res.set('Cache-Control', 'no-store').json({ recoveryCode })
  } catch (err) {
    next(err)
  }
})

export default router
