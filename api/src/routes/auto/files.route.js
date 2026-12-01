/**
 * Axis 2 - Files API (full CRUD, Labs 5 and 6)
 *   POST   /api/files               -> upload 1 to 10 files (field "files", max 32 MB each)   SCRUM-12
 *                                      optional field "folderId" to upload into a folder      FR-STO-03
 *   GET    /api/files               -> list my files                                          SCRUM-12
 *                                      ?folderId=<id> (one folder) or ?folderId=root (root only)
 *   GET    /api/files/:id           -> information of one file
 *   GET    /api/files/:id/download  -> download the decrypted file                            FR-STO-09
 *   PUT    /api/files/:id           -> rename and/or move a file
 *                                      body: { "name"?: "new-name.pdf", "folderId"?: "<id>" | null }
 *   DELETE /api/files/:id           -> delete a file                                          FR-STO-04
 */
import { Router } from 'express'
import multer from 'multer'
import {
  saveFile,
  listFiles,
  getFile,
  downloadFile,
  renameFile,
  moveFile,
  deleteFile,
  validateFileName,
  MAX_FILE_SIZE,
  MAX_FILES
} from '../../services/file.service.js'
import { enqueueScan } from '../../services/scan.queue.js'
import { folderExists, isUuid } from '../../services/folder.service.js'
import { getOwnerId } from '../../utils/owner.js'

export { getOwnerId }

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILES }
})

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function notFound (res) {
  return res.status(404).json({ error: true, message: 'File not found' })
}

function folderNotFound (res) {
  return res.status(404).json({ error: true, message: 'Folder not found' })
}

/**
 * Reads a folder id sent by the client.
 * Returns null for "the root", the id if it is one of my folders,
 * or undefined if the folder does not exist.
 */
async function resolveFolderId (ownerId, value) {
  if (value === null || value === undefined || value === '' || value === 'root') return null
  if (!isUuid(value)) return undefined
  return (await folderExists(ownerId, value)) ? value : undefined
}

const router = Router()

// An id that is not a UUID can never exist: answer 404 without asking the database
router.param('id', (req, res, next, id) => {
  if (!UUID_REGEX.test(id)) return notFound(res)
  next()
})

// CREATE
router.post('/api/files', (req, res, next) => {
  upload.array('files', MAX_FILES)(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: true, message: 'File too large (max 32 MB)' })
      }
      return res.status(400).json({ error: true, message: err.message })
    }
    if (err) return next(err)

    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: true, message: 'No file provided' })
    }

    try {
      const ownerId = getOwnerId(req)
      const folderId = await resolveFolderId(ownerId, req.body?.folderId)
      if (folderId === undefined) return folderNotFound(res)

      const saved = []
      for (const file of req.files) {
        const savedFile = await saveFile(ownerId, file, folderId)
        saved.push(savedFile)
        enqueueScan(savedFile.id)
      }
      res.status(201).json({ files: saved })
    } catch (e) {
      next(e)
    }
  })
})

// READ all
router.get('/api/files', async (req, res, next) => {
  try {
    const ownerId = getOwnerId(req)
    const filter = req.query.folderId
    if (filter === undefined) {
      return res.status(200).json({ files: await listFiles(ownerId) })
    }
    const folderId = await resolveFolderId(ownerId, filter)
    if (folderId === undefined) return folderNotFound(res)
    res.status(200).json({ files: await listFiles(ownerId, folderId) })
  } catch (e) {
    next(e)
  }
})

// READ one
router.get('/api/files/:id', async (req, res, next) => {
  try {
    const file = await getFile(getOwnerId(req), req.params.id)
    if (!file) return notFound(res)
    res.status(200).json({ file })
  } catch (e) {
    next(e)
  }
})

// READ content (download)
router.get('/api/files/:id/download', async (req, res, next) => {
  try {
    const file = await downloadFile(getOwnerId(req), req.params.id)
    if (!file) return notFound(res)
    res.status(200)
    res.type(file.mimeType || 'application/octet-stream')
    res.attachment(file.name)
    res.send(file.content)
  } catch (e) {
    next(e)
  }
})

// UPDATE (rename and/or move into a folder)
router.put('/api/files/:id', async (req, res, next) => {
  const body = req.body || {}
  const hasName = body.name !== undefined
  const hasFolder = body.folderId !== undefined

  if (!hasName && !hasFolder) {
    return res.status(400).json({ error: true, message: 'name is required (or folderId to move the file)' })
  }
  if (hasName) {
    const error = validateFileName(body.name)
    if (error) return res.status(400).json({ error: true, message: error })
  }

  try {
    const ownerId = getOwnerId(req)
    let file = null

    if (hasFolder) {
      const folderId = await resolveFolderId(ownerId, body.folderId)
      if (folderId === undefined) return folderNotFound(res)
      file = await moveFile(ownerId, req.params.id, folderId)
      if (!file) return notFound(res)
    }
    if (hasName) {
      file = await renameFile(ownerId, req.params.id, body.name)
      if (!file) return notFound(res)
    }

    res.status(200).json({ file })
  } catch (e) {
    next(e)
  }
})

// DELETE
router.delete('/api/files/:id', async (req, res, next) => {
  try {
    const deleted = await deleteFile(getOwnerId(req), req.params.id)
    if (!deleted) return notFound(res)
    res.status(204).end()
  } catch (e) {
    next(e)
  }
})

export default router
