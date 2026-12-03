/**
 * Axis 2 - Files API (full CRUD, Labs 5 and 6)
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
import { addAuditLog } from '../../services/audit.service.js'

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

async function resolveFolderId (ownerId, value) {
  if (value === null || value === undefined || value === '' || value === 'root') return null
  if (!isUuid(value)) return undefined
  return (await folderExists(ownerId, value)) ? value : undefined
}

const router = Router()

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
        addAuditLog('FILE_UPLOAD', { fileId: savedFile.id, ownerId, name: savedFile.original_name })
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
    const ownerId = getOwnerId(req)
    const file = await downloadFile(ownerId, req.params.id)
    if (!file) return notFound(res)
    addAuditLog('FILE_DOWNLOAD', { fileId: req.params.id, ownerId })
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
      addAuditLog('FILE_MOVE', { fileId: req.params.id, ownerId, folderId })
    }
    if (hasName) {
      file = await renameFile(ownerId, req.params.id, body.name)
      if (!file) return notFound(res)
      addAuditLog('FILE_RENAME', { fileId: req.params.id, ownerId, newName: body.name })
    }

    res.status(200).json({ file })
  } catch (e) {
    next(e)
  }
})

// DELETE
router.delete('/api/files/:id', async (req, res, next) => {
  try {
    const ownerId = getOwnerId(req)
    const deleted = await deleteFile(ownerId, req.params.id)
    if (!deleted) return notFound(res)
    addAuditLog('FILE_DELETE', { fileId: req.params.id, ownerId })
    res.status(204).end()
  } catch (e) {
    next(e)
  }
})

export default router
