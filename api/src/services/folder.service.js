/**
 * Folder logic for axis 2 - CRUD on the "folder" entity (Lab 6, FR-STO-03).
 * A user can create, rename, move and delete folders.
 * A folder can contain files and other folders (parent_id = null means "at the root").
 *
 * Every function takes the owner id: a user can only see or change his own folders.
 */
import { randomUUID } from 'node:crypto'
import { query } from '../config/db.js'
import { deleteObject } from '../config/storage.js'
import { validateFileName } from './file.service.js'

const COLUMNS = 'id, name, parent_id, created_at'
const FILE_COLUMNS = 'id, original_name, mime_type, size_bytes, scan_status, folder_id, created_at'
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Error with an HTTP status, sent as { error: true, message } by the error handler. */
export class FolderError extends Error {
  constructor (status, message) {
    super(message)
    this.name = 'FolderError'
    this.status = status
  }
}

export function isUuid (value) {
  return typeof value === 'string' && UUID_REGEX.test(value)
}

/** Returns one of my folders, or null. */
async function getOwnedFolder (ownerId, id) {
  if (!isUuid(id)) return null
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM folders WHERE id = $1 AND owner_id = $2`,
    [id, ownerId]
  )
  return rows[0] || null
}

/** True if one of my folders with this id exists. Used by the files API. */
export async function folderExists (ownerId, id) {
  return (await getOwnedFolder(ownerId, id)) !== null
}

/** True if a folder with the same name (any case) already exists in the same place. */
async function nameTaken (ownerId, parentId, name, exceptId = null) {
  const { rows } = await query(
    `SELECT 1 FROM folders
     WHERE owner_id = $1
       AND parent_id IS NOT DISTINCT FROM $2
       AND lower(name) = lower($3)
       AND ($4::uuid IS NULL OR id <> $4::uuid)`,
    [ownerId, parentId, name, exceptId]
  )
  return rows.length > 0
}

/** Returns the id of the folder and the ids of all its subfolders, at any depth. */
async function getTreeIds (ownerId, id) {
  const { rows } = await query(
    `WITH RECURSIVE tree AS (
       SELECT id FROM folders WHERE id = $1 AND owner_id = $2
       UNION ALL
       SELECT f.id FROM folders f JOIN tree t ON f.parent_id = t.id
     )
     SELECT id FROM tree`,
    [id, ownerId]
  )
  return rows.map(row => row.id)
}

/** Checks a name and returns it without spaces around it. */
function cleanName (name) {
  const error = validateFileName(name)
  if (error) throw new FolderError(400, error)
  return name.trim()
}

/** Checks a parent folder id (null = root). Returns the id to store. */
async function checkParent (ownerId, parentId) {
  if (parentId === null || parentId === undefined || parentId === '' || parentId === 'root') {
    return null
  }
  if (!(await folderExists(ownerId, parentId))) {
    throw new FolderError(404, 'Parent folder not found')
  }
  return parentId
}

// CREATE ---------------------------------------------------------------

export async function createFolder (ownerId, { name, parentId } = {}) {
  const folderName = cleanName(name)
  const parent = await checkParent(ownerId, parentId)

  if (await nameTaken(ownerId, parent, folderName)) {
    throw new FolderError(409, 'A folder with this name already exists here')
  }

  const { rows } = await query(
    `INSERT INTO folders (id, owner_id, name, parent_id)
     VALUES ($1, $2, $3, $4)
     RETURNING ${COLUMNS}`,
    [randomUUID(), ownerId, folderName, parent]
  )
  return rows[0]
}

// READ -----------------------------------------------------------------

/** All my folders (flat list, each one has its parent_id). */
export async function listFolders (ownerId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM folders WHERE owner_id = $1 ORDER BY lower(name)`,
    [ownerId]
  )
  return rows
}

/** One folder with what is inside: its subfolders and its files. Null if not found. */
export async function getFolderContent (ownerId, id) {
  const folder = await getOwnedFolder(ownerId, id)
  if (!folder) return null

  const folders = await query(
    `SELECT ${COLUMNS} FROM folders WHERE parent_id = $1 AND owner_id = $2 ORDER BY lower(name)`,
    [id, ownerId]
  )
  const files = await query(
    `SELECT ${FILE_COLUMNS} FROM files WHERE folder_id = $1 AND owner_id = $2 ORDER BY created_at DESC`,
    [id, ownerId]
  )
  return { folder, folders: folders.rows, files: files.rows }
}

// UPDATE ---------------------------------------------------------------

/**
 * Renames and/or moves a folder.
 * changes: { name?, parentId? }  (parentId null or "root" = move to the root)
 * Returns the updated folder, or null if not found.
 */
export async function updateFolder (ownerId, id, changes = {}) {
  const hasName = changes.name !== undefined
  const hasParent = changes.parentId !== undefined
  if (!hasName && !hasParent) {
    throw new FolderError(400, 'Nothing to update: send name and/or parentId')
  }

  const folder = await getOwnedFolder(ownerId, id)
  if (!folder) return null

  const name = hasName ? cleanName(changes.name) : folder.name
  let parentId = folder.parent_id

  if (hasParent) {
    parentId = await checkParent(ownerId, changes.parentId)
    if (parentId !== null) {
      const treeIds = await getTreeIds(ownerId, id)
      if (treeIds.includes(parentId)) {
        throw new FolderError(400, 'A folder cannot be moved into itself or one of its subfolders')
      }
    }
  }

  if (await nameTaken(ownerId, parentId, name, id)) {
    throw new FolderError(409, 'A folder with this name already exists here')
  }

  const { rows } = await query(
    `UPDATE folders SET name = $3, parent_id = $4
     WHERE id = $1 AND owner_id = $2
     RETURNING ${COLUMNS}`,
    [id, ownerId, name, parentId]
  )
  return rows[0] || null
}

// DELETE ---------------------------------------------------------------

/**
 * Deletes a folder.
 * If it is not empty, force must be true: then its subfolders and all the files
 * inside are deleted too (content in SeaweedFS + information in PostgreSQL).
 * Returns false if the folder does not exist.
 */
export async function deleteFolder (ownerId, id, { force = false } = {}) {
  const folder = await getOwnedFolder(ownerId, id)
  if (!folder) return false

  const treeIds = await getTreeIds(ownerId, id)
  const { rows: files } = await query(
    'SELECT id, storage_key FROM files WHERE owner_id = $1 AND folder_id = ANY($2::uuid[])',
    [ownerId, treeIds]
  )

  const isEmpty = treeIds.length === 1 && files.length === 0
  if (!isEmpty && !force) {
    throw new FolderError(409, 'Folder is not empty: add ?force=true to delete it with everything inside')
  }

  for (const file of files) {
    await deleteObject(file.storage_key)
  }
  if (files.length > 0) {
    await query(
      'DELETE FROM files WHERE owner_id = $1 AND id = ANY($2::uuid[])',
      [ownerId, files.map(file => file.id)]
    )
  }

  // Subfolders are deleted by ON DELETE CASCADE
  await query('DELETE FROM folders WHERE id = $1 AND owner_id = $2', [id, ownerId])
  return true
}
