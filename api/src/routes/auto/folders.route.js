/**
 * Axis 2 - Folders API (full CRUD, Lab 6, FR-STO-03)
 *   GET    /api/folders              -> list all my folders
 *   GET    /api/folders/:id          -> one folder with its subfolders and files
 *   POST   /api/folders              -> create   body: { "name": "Invoices", "parentId": null }
 *   PUT    /api/folders/:id          -> rename and/or move   body: { "name"?: "...", "parentId"?: "<id>" | null }
 *   DELETE /api/folders/:id          -> delete an empty folder
 *   DELETE /api/folders/:id?force=true -> delete a folder with everything inside
 */
import { Router } from 'express'
import {
  listFolders,
  getFolderContent,
  createFolder,
  updateFolder,
  deleteFolder,
  isUuid
} from '../../services/folder.service.js'
import { getOwnerId } from '../../utils/owner.js'

function notFound (res) {
  return res.status(404).json({ error: true, message: 'Folder not found' })
}

const router = Router()

// An id that is not a UUID can never exist: answer 404 without asking the database
router.param('folderId', (req, res, next, id) => {
  if (!isUuid(id)) return notFound(res)
  next()
})

// READ all
router.get('/api/folders', async (req, res, next) => {
  try {
    const folders = await listFolders(getOwnerId(req))
    res.status(200).json({ folders })
  } catch (e) {
    next(e)
  }
})

// READ one (with its content)
router.get('/api/folders/:folderId', async (req, res, next) => {
  try {
    const content = await getFolderContent(getOwnerId(req), req.params.folderId)
    if (!content) return notFound(res)
    res.status(200).json(content)
  } catch (e) {
    next(e)
  }
})

// CREATE
router.post('/api/folders', async (req, res, next) => {
  try {
    const folder = await createFolder(getOwnerId(req), {
      name: req.body?.name,
      parentId: req.body?.parentId
    })
    res.status(201).json({ folder })
  } catch (e) {
    next(e)
  }
})

// UPDATE (rename and/or move)
router.put('/api/folders/:folderId', async (req, res, next) => {
  try {
    const folder = await updateFolder(getOwnerId(req), req.params.folderId, {
      name: req.body?.name,
      parentId: req.body?.parentId
    })
    if (!folder) return notFound(res)
    res.status(200).json({ folder })
  } catch (e) {
    next(e)
  }
})

// DELETE
router.delete('/api/folders/:folderId', async (req, res, next) => {
  try {
    const deleted = await deleteFolder(getOwnerId(req), req.params.folderId, {
      force: req.query.force === 'true'
    })
    if (!deleted) return notFound(res)
    res.status(204).end()
  } catch (e) {
    next(e)
  }
})

export default router
