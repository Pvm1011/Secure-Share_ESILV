/**
 * SCRUM-26 - Share links (FR-STO-06, FR-THR-05)
 * SCRUM-27 - Revoke a link (FR-STO-07)
 * SCRUM-28 - List my links (FR-STO-08)
 *
 * The owner of a clean file can create a link for someone who has no account:
 *  - the link expires after 1 to 30 days
 *  - it can have a password and a maximum number of downloads
 *  - it cannot be guessed: 32 random bytes (256 bits)
 *
 * Security choices:
 *  - the database only keeps a SHA-256 fingerprint of the link, never the link itself,
 *    so a copy of the database is not enough to download the files
 *  - the password is hashed with scrypt (Node.js crypto) and a random salt
 *  - a file that is not "clean" (axis 3) can never be shared or downloaded
 */
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { query } from '../config/db.js'
import { downloadFile, QuarantineError } from './file.service.js'
import { sha256 } from '../utils/crypto.js'

export const MAX_DAYS = 30
export const DEFAULT_DAYS = 7
export const MIN_PASSWORD_LENGTH = 8
export const MAX_DOWNLOADS_LIMIT = 1000

/** Error with an HTTP status, sent as { error: true, message } by the error handler. */
export class LinkError extends Error {
  constructor (status, message) {
    super(message)
    this.name = 'LinkError'
    this.status = status
  }
}

export async function initShareLinksTable () {
  await query(`
    CREATE TABLE IF NOT EXISTS share_links (
      id              UUID PRIMARY KEY,
      file_id         UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      owner_id        TEXT NOT NULL,
      token_hash      TEXT NOT NULL UNIQUE,
      password_hash   TEXT,
      expires_at      TIMESTAMPTZ NOT NULL,
      max_downloads   INTEGER,
      download_count  INTEGER NOT NULL DEFAULT 0,
      revoked_at      TIMESTAMPTZ,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `)
}

// ---------- Small helpers (exported for the unit tests)

export function createToken () {
  return randomBytes(32).toString('base64url')
}

export function hashToken (token) {
  return sha256(Buffer.from(String(token)))
}

export function hashPassword (password) {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 32)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

export function checkPassword (password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false
  const [algo, saltHex, hashHex] = stored.split('$')
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false
  const expected = Buffer.from(hashHex, 'hex')
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length)
  return timingSafeEqual(actual, expected)
}

/**
 * Checks the options sent by the owner.
 * Returns { days, password, maxDownloads } or throws a LinkError (400).
 */
export function validateLinkOptions (options = {}) {
  const days = options.expiresInDays === undefined ? DEFAULT_DAYS : Number(options.expiresInDays)
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    throw new LinkError(400, `expiresInDays must be a whole number between 1 and ${MAX_DAYS}`)
  }

  let password = null
  if (options.password !== undefined && options.password !== null && options.password !== '') {
    if (typeof options.password !== 'string' || options.password.length < MIN_PASSWORD_LENGTH) {
      throw new LinkError(400, `password must have at least ${MIN_PASSWORD_LENGTH} characters`)
    }
    password = options.password
  }

  let maxDownloads = null
  if (options.maxDownloads !== undefined && options.maxDownloads !== null && options.maxDownloads !== '') {
    maxDownloads = Number(options.maxDownloads)
    if (!Number.isInteger(maxDownloads) || maxDownloads < 1 || maxDownloads > MAX_DOWNLOADS_LIMIT) {
      throw new LinkError(400, `maxDownloads must be a whole number between 1 and ${MAX_DOWNLOADS_LIMIT}`)
    }
  }

  return { days, password, maxDownloads }
}

/** Builds the address the owner sends to the other person (a page of the website). */
export function buildLinkUrl (token) {
  const base = (process.env.PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '')
  return `${base}/s/${token}`
}

/** Explains why a link cannot be used anymore, or returns null if it is still valid. */
export function linkProblem (link, now = new Date()) {
  if (link.revoked_at) return 'This link has been revoked'
  if (new Date(link.expires_at) <= now) return 'This link has expired'
  if (link.max_downloads !== null && link.download_count >= link.max_downloads) {
    return 'This link has reached its download limit'
  }
  return null
}

// ---------- Owner side

/**
 * Creates a share link for one of my files.
 * Returns null if the file does not exist or is not mine.
 * The token is returned only once, here: it is not stored.
 */
export async function createLink (ownerId, fileId, options) {
  const { days, password, maxDownloads } = validateLinkOptions(options)

  const { rows } = await query(
    'SELECT id, original_name, scan_status FROM files WHERE id = $1 AND owner_id = $2',
    [fileId, ownerId]
  )
  const file = rows[0]
  if (!file) return null

  // FR-THR-05: a file cannot be shared until its scan is clean
  if (file.scan_status !== 'clean') {
    throw new QuarantineError(file.scan_status)
  }

  const token = createToken()
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000)

  const result = await query(
    `INSERT INTO share_links (id, file_id, owner_id, token_hash, password_hash, expires_at, max_downloads)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, file_id, expires_at, max_downloads, download_count, created_at`,
    [
      randomUUID(), fileId, ownerId, hashToken(token),
      password ? hashPassword(password) : null, expiresAt, maxDownloads
    ]
  )

  return {
    ...result.rows[0],
    file_name: file.original_name,
    has_password: password !== null,
    token,
    url: buildLinkUrl(token)
  }
}

/** Status of a link for its owner: active, revoked, expired or used up. */
export function linkStatus (link, now = new Date()) {
  if (link.revoked_at) return 'revoked'
  if (new Date(link.expires_at) <= now) return 'expired'
  if (link.max_downloads !== null && link.download_count >= link.max_downloads) return 'used up'
  return 'active'
}

/**
 * SCRUM-28 - Lists my links, newest first.
 * By default only the links that still work (FR-STO-08: "active shares and links").
 * With all = true, also the revoked, expired and used-up ones.
 * The address of a link is never shown again: only its fingerprint is stored.
 */
export async function listLinks (ownerId, { all = false } = {}) {
  const { rows } = await query(
    `SELECT l.id, l.file_id, f.original_name AS file_name, l.expires_at, l.max_downloads,
            l.download_count, l.revoked_at, l.created_at,
            (l.password_hash IS NOT NULL) AS has_password
     FROM share_links l
     JOIN files f ON f.id = l.file_id
     WHERE l.owner_id = $1
     ORDER BY l.created_at DESC`,
    [ownerId]
  )
  const links = rows.map(link => ({ ...link, status: linkStatus(link) }))
  return all ? links : links.filter(link => link.status === 'active')
}

/**
 * SCRUM-27 - Revokes one of my links. Access is refused right away (FR-STO-07).
 * The link is kept (not deleted) so that the history stays and a later access
 * to a revoked link can be detected (axis 4, FR-MON-04).
 * Returns false if the link does not exist or is not mine.
 */
export async function revokeLink (ownerId, id) {
  const { rows } = await query(
    `UPDATE share_links SET revoked_at = COALESCE(revoked_at, now())
     WHERE id = $1 AND owner_id = $2
     RETURNING id`,
    [id, ownerId]
  )
  return rows.length > 0
}

// ---------- Public side (no account needed)

async function findLink (token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null
  const { rows } = await query(
    `SELECT l.id, l.file_id, l.owner_id, l.password_hash, l.expires_at, l.max_downloads,
            l.download_count, l.revoked_at,
            f.original_name, f.mime_type, f.size_bytes, f.scan_status
     FROM share_links l
     JOIN files f ON f.id = l.file_id
     WHERE l.token_hash = $1`,
    [hashToken(token)]
  )
  return rows[0] || null
}

/** What the visitor sees before downloading. Throws 404 (unknown) or 410 (no longer valid). */
export async function getLinkInfo (token) {
  const link = await findLink(token)
  if (!link) throw new LinkError(404, 'Link not found')

  const problem = linkProblem(link)
  if (problem) throw new LinkError(410, problem)

  return {
    file_name: link.original_name,
    size_bytes: link.size_bytes,
    expires_at: link.expires_at,
    needs_password: link.password_hash !== null,
    downloads_left: link.max_downloads === null ? null : link.max_downloads - link.download_count,
    available: link.scan_status === 'clean'
  }
}

/**
 * Downloads the file behind a link.
 * Checks, in this order: link exists (404), still valid (410), password (401),
 * file clean (403), then counts the download.
 */
export async function downloadWithLink (token, password) {
  const link = await findLink(token)
  if (!link) throw new LinkError(404, 'Link not found')

  const problem = linkProblem(link)
  if (problem) throw new LinkError(410, problem)

  if (link.password_hash !== null && !checkPassword(password, link.password_hash)) {
    throw new LinkError(401, 'Wrong password')
  }

  if (link.scan_status !== 'clean') {
    throw new QuarantineError(link.scan_status)
  }

  // Counts the download only if the link is still valid at this exact moment
  // (two people clicking at the same time cannot go over the limit)
  const counted = await query(
    `UPDATE share_links SET download_count = download_count + 1
     WHERE id = $1 AND revoked_at IS NULL AND expires_at > now()
       AND (max_downloads IS NULL OR download_count < max_downloads)
     RETURNING download_count`,
    [link.id]
  )
  if (counted.rows.length === 0) {
    throw new LinkError(410, 'This link has reached its download limit')
  }

  const file = await downloadFile(link.owner_id, link.file_id)
  if (!file) throw new LinkError(404, 'Link not found')
  return file
}
