import jwt from 'jsonwebtoken'

const issuer = 'secureshare-api'
const audience = 'secureshare-client'

export function signingKey () {
  const key = process.env.JWT_SECRET
  if (!key || key.length < 32 || key.startsWith('change-me')) {
    throw new Error('Set JWT_SECRET to an independent random secret of at least 32 characters')
  }
  return key
}

export function issueToken (user) {
  return jwt.sign({ role: user.role }, signingKey(), {
    subject: String(user.id),
    algorithm: 'HS256',
    issuer,
    audience,
    expiresIn: process.env.JWT_EXPIRES_IN || '1h'
  })
}

export function authenticate (req, res, next) {
  const match = /^Bearer ([^ ]+)$/i.exec(req.get('Authorization') || '')
  try {
    if (!match) throw new Error('Missing token')
    const claims = jwt.verify(match[1], signingKey(), { algorithms: ['HS256'], issuer, audience })
    if (!claims.sub || !claims.exp) throw new Error('Incomplete token')
    req.user = { id: claims.sub, role: claims.role }
  } catch {
    return res.status(401).json({ message: 'Please sign in again.' })
  }
  next()
}
