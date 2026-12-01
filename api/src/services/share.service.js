/**
 * Share a file or a folder with another user (FR-STO-05, FR-STO-07, FR-THR-05)
 *  - SCRUM-25: share one file
 *  - folders:  share a whole folder, with everything inside (subfolders and files),
 *              including the files added later
 *
 * The colleague can only VIEW and DOWNLOAD: he cannot rename, move, delete
 * or share again (those routes only work on one's own files and folders).
 * A file can only be downloaded once its scan is clean.
 * The owner can revoke a share at any time: access is refused right away.
 */
import { randomUUID } from 'node:crypto'
import { query } from '../config/db.js'
import { downloadFile, QuarantineError } from './file.service.js'

const FILE_COLUMNS = 'f.id, f.original_name, f.mime_type, f.size_bytes, f.scan_status, f.created_at'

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
  await query(`
    CREATE TABLE IF NOT EXISTS folder_shares (
      id            UUID PRIMARY KEY,
      folder_id     UUID NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
      owner_id      TEXT NOT NULL,
      recipient_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (folder_id, recipient_id)
    )
  `)
}

// ---------- Helpers

function readEmail (email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : ''
}

/** Checks the email, finds the user and refuses myself. */
async function findRecipient (ownerId, email) {
  const users = await query('SELECT id, username, email FROM users WHERE email = $1', [email])
  const recipient = users.rows[0]
  if (!recipient) throw new ShareError(404, 'No SecureShare user with this email')
  if (String(recipient.id) === String(ownerId)) {
    throw new ShareError(400, 'You cannot share with yourself')
  }
  return recipient
}

function checkEmail (email) {
  const address = readEmail(email)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    throw new ShareError(400, 'Enter the email of a SecureShare user')
  }
  return address
}

/** Inserts a share, and turns a duplicate into a clear 409. */
async function insertShare (sql, params, what) {
  try {
    const { rows } = await query(sql, params)
    return rows[0]
  } catch (err) {
    if (err.code === '23505') {
      throw new ShareError(409, `This ${what} is already shared with this user`)
    }
    throw err
  }
}

/**
 * Returns the owner of a folder if this folder, or one of its parent folders,
 * is shared with this user. Otherwise returns null.
 */
async function sharedFolderOwner (userId, folderId) {
  const { rows } = await query(
    `WITH RECURSIVE ancestors AS (
       SELECT id, parent_id FROM folders WHERE id = $1
       UNION ALL
       SELECT f.id, f.parent_id FROM folders f JOIN ancestors a ON f.id = a.parent_id
     )
     SELECT s.owner_id FROM folder_shares s
     WHERE s.folder_id IN (SELECT id FROM ancestors) AND s.recipient_id::text = $2
     LIMIT 1`,
    [folderId, String(userId)]
  )
  return rows[0]?.owner_id ?? null
}

// ---------- Owner side

/**
 * Shares one of my clean files with the user who has this email.
 * Returns null if the file does not exist or is not mine.
 */
export async function shareFile (ownerId, fileId, email) {
  const address = checkEmail(email)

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

  const recipient = await findRecipient(ownerId, address)
  const share = await insertShare(
    `INSERT INTO file_shares (id, file_id, owner_id, recipient_id)
     VALUES ($1, $2, $3, $4)
     RETURNING id, file_id, created_at`,
    [randomUUID(), fileId, ownerId, recipient.id],
    'file'
  )
  return {
    ...share,
    file_name: file.original_name,
    recipient: { username: recipient.username, email: recipient.email }
  }
}

/**
 * Shares one of my folders (with everything inside) with the user who has this email.
 * Files that are not clean stay visible but cannot be downloaded (FR-THR-05).
 * Returns null if the folder does not exist or is not mine.
 */
export async function shareFolder (ownerId, folderId, email) {
  const address = checkEmail(email)

  const folders = await query(
    'SELECT id, name FROM folders WHERE id = $1 AND owner_id = $2',
    [folderId, ownerId]
  )
  const folder = folders.rows[0]
  if (!folder) return null

  const recipient = await findRecipient(ownerId, address)
  const share = await insertShare(
    `INSERT INTO folder_shares (id, folder_id, owner_id, recipient_id)
     VALUES ($1, $2, $3, $4)
     RETURNING id, folder_id, created_at`,
    [randomUUID(), folderId, ownerId, recipient.id],
    'folder'
  )
  return {
    ...share,
    folder_name: folder.name,
    recipient: { username: recipient.username, email: recipient.email }
  }
}

/** The people I shared my files and folders with (FR-STO-08), newest first. */
export async function listMyShares (ownerId) {
  const files = await query(
    `SELECT s.id, 'file' AS type, s.file_id AS item_id, f.original_name AS item_name, s.created_at,
            u.username AS recipient_username, u.email AS recipient_email
     FROM file_shares s
     JOIN files f ON f.id = s.file_id
     JOIN users u ON u.id = s.recipient_id
     WHERE s.owner_id = $1`,
    [ownerId]
  )
  const folders = await query(
    `SELECT s.id, 'folder' AS type, s.folder_id AS item_id, d.name AS item_name, s.created_at,
            u.username AS recipient_username, u.email AS recipient_email
     FROM folder_shares s
     JOIN folders d ON d.id = s.folder_id
     JOIN users u ON u.id = s.recipient_id
     WHERE s.owner_id = $1`,
    [ownerId]
  )
  return [...files.rows, ...folders.rows]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
}

/** Revokes one of my shares, file or folder (FR-STO-07). Returns false if not found or not mine. */
export async function revokeShare (ownerId, shareId) {
  const files = await query(
    'DELETE FROM file_shares WHERE id = $1 AND owner_id = $2 RETURNING id',
    [shareId, ownerId]
  )
  if (files.rows.length > 0) return true

  const folders = await query(
    'DELETE FROM folder_shares WHERE id = $1 AND owner_id = $2 RETURNING id',
    [shareId, ownerId]
  )
  return folders.rows.length > 0
}

// ---------- Recipient side (read only)

/** The files other users shared with me, one by one, newest first. */
export async function listSharedWithMe (userId) {
  const { rows } = await query(
    `SELECT ${FILE_COLUMNS}, s.created_at AS shared_at, u.username AS owner_username
     FROM file_shares s
     JOIN files f ON f.id = s.file_id
     JOIN users u ON u.id::text = s.owner_id
     WHERE s.recipient_id::text = $1
     ORDER BY s.created_at DESC`,
    [String(userId)]
  )
  return rows
}

/** The folders other users shared with me, newest first. */
export async function listFoldersSharedWithMe (userId) {
  const { rows } = await query(
    `SELECT d.id, d.name, s.created_at AS shared_at, u.username AS owner_username
     FROM folder_shares s
     JOIN folders d ON d.id = s.folder_id
     JOIN users u ON u.id::text = s.owner_id
     WHERE s.recipient_id::text = $1
     ORDER BY s.created_at DESC`,
    [String(userId)]
  )
  return rows
}

/**
 * What is inside a folder that was shared with me (or inside one of its subfolders).
 * Returns null if I have no access.
 */
export async function getSharedFolderContent (userId, folderId) {
  const ownerId = await sharedFolderOwner(userId, folderId)
  if (!ownerId) return null

  const folder = await query('SELECT id, name, parent_id FROM folders WHERE id = $1', [folderId])
  const folders = await query(
    'SELECT id, name, created_at FROM folders WHERE parent_id = $1 AND owner_id = $2 ORDER BY lower(name)',
    [folderId, ownerId]
  )
  const files = await query(
    `SELECT ${FILE_COLUMNS} FROM files f WHERE f.folder_id = $1 AND f.owner_id = $2 ORDER BY f.created_at DESC`,
    [folderId, ownerId]
  )
  return { folder: folder.rows[0], folders: folders.rows, files: files.rows }
}

/**
 * Downloads a file shared with me, directly or through a shared folder.
 * Returns null if I have no access.
 * The scan and integrity checks are the ones of a normal download.
 */
export async function downloadSharedFile (userId, fileId) {
  const direct = await query(
    `SELECT s.owner_id FROM file_shares s
     WHERE s.file_id = $1 AND s.recipient_id::text = $2`,
    [fileId, String(userId)]
  )
  if (direct.rows[0]) return downloadFile(direct.rows[0].owner_id, fileId)

  const files = await query('SELECT owner_id, folder_id FROM files WHERE id = $1', [fileId])
  const file = files.rows[0]
  if (!file || !file.folder_id) return null

  const ownerId = await sharedFolderOwner(userId, file.folder_id)
  if (!ownerId || String(ownerId) !== String(file.owner_id)) return null
  return downloadFile(ownerId, fileId)
}
