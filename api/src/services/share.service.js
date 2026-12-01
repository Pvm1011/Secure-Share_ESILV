/**
 * Story 1 - Share a file with another user (FR-STO-05, FR-STO-07, FR-THR-05)
 *
 * The owner of a clean file can share it with a colleague who has an account.
 * The colleague can only VIEW and DOWNLOAD it: he cannot rename, move, delete
 * or share it again (those routes only work on one's own files).
 * The owner can revoke the share at any time: access is refused right away.
 */
import { randomUUID } from 'node:crypto'
import { query } from '../config/db.js'
import { downloadFile, QuarantineError } from './file.service.js'

/** Error with an HTTP status, sent as { error: true, message } by the error handler. */
export class ShareError extends Error {
  constructor (status, message) {
    super(message)
    this.name = 'ShareError'
    this.status = status
  }
}

export async function initFileSharesTable () {
  await query(`
    CREATE TABLE IF NOT EXISTS file_shares (
      id            UUID PRIMARY KEY,
      file_id       UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      owner_id      TEXT NOT NULL,
      recipient_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (file_id, recipient_id)
    )
  `)
}

function readEmail (email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : ''
}

// ---------- Owner side

/**
 * Shares one of my clean files with the user who has this email.
 * Returns null if the file does not exist or is not mine.
 */
export async function shareFile (ownerId, fileId, email) {
  const address = readEmail(email)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    throw new ShareError(400, 'Enter the email of a SecureShare user')
  }

  const files = await query(
    'SELECT id, original_name, scan_status FROM files WHERE id = $1 AND owner_id = $2',
    [fileId, ownerId]
  )
  const file = files.rows[0]
  if (!file) return null

  // FR-THR-05: a file cannot be shared until its scan is clean
  if (file.scan_status !== 'clean') {
    throw new QuarantineError(file.scan_status)
  }

  const users = await query('SELECT id, username, email FROM users WHERE email = $1', [address])
  const recipient = users.rows[0]
  if (!recipient) throw new ShareError(404, 'No SecureShare user with this email')
  if (String(recipient.id) === String(ownerId)) {
    throw new ShareError(400, 'You cannot share a file with yourself')
  }

  try {
    const { rows } = await query(
      `INSERT INTO file_shares (id, file_id, owner_id, recipient_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, file_id, created_at`,
      [randomUUID(), fileId, ownerId, recipient.id]
    )
    return {
      ...rows[0],
      file_name: file.original_name,
      recipient: { username: recipient.username, email: recipient.email }
    }
  } catch (err) {
    if (err.code === '23505') {
      throw new ShareError(409, 'This file is already shared with this user')
    }
    throw err
  }
}

/** The people I shared my files with (FR-STO-08), newest first. */
export async function listMyShares (ownerId) {
  const { rows } = await query(
    `SELECT s.id, s.file_id, f.original_name AS file_name, s.created_at,
            u.username AS recipient_username, u.email AS recipient_email
     FROM file_shares s
     JOIN files f ON f.id = s.file_id
     JOIN users u ON u.id = s.recipient_id
     WHERE s.owner_id = $1
     ORDER BY s.created_at DESC`,
    [ownerId]
  )
  return rows
}

/** Revokes one of my shares (FR-STO-07). Returns false if not found or not mine. */
export async function revokeShare (ownerId, shareId) {
  const { rows } = await query(
    'DELETE FROM file_shares WHERE id = $1 AND owner_id = $2 RETURNING id',
    [shareId, ownerId]
  )
  return rows.length > 0
}

// ---------- Recipient side (read only)

/** The files other users shared with me, newest first. */
export async function listSharedWithMe (userId) {
  const { rows } = await query(
    `SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.scan_status,
            s.created_at AS shared_at, u.username AS owner_username
     FROM file_shares s
     JOIN files f ON f.id = s.file_id
     JOIN users u ON u.id::text = s.owner_id
     WHERE s.recipient_id::text = $1
     ORDER BY s.created_at DESC`,
    [String(userId)]
  )
  return rows
}

/**
 * Downloads a file that was shared with me.
 * Returns null if it is not (or no longer) shared with me.
 * The scan and integrity checks are the ones of a normal download.
 */
export async function downloadSharedFile (userId, fileId) {
  const { rows } = await query(
    `SELECT s.owner_id FROM file_shares s
     WHERE s.file_id = $1 AND s.recipient_id::text = $2`,
    [fileId, String(userId)]
  )
  const share = rows[0]
  if (!share) return null
  return downloadFile(share.owner_id, fileId)
}
