/**
 * Share a file or a folder with another user (FR-STO-05, FR-STO-07, FR-STO-08)
 *
 * Owner:
 *   POST   /api/files/:fileId/shares                 -> share a clean file      body: { "email": "colleague@example.com" }
 *   POST   /api/folders/:folderId/shares             -> share a whole folder    body: { "email": "colleague@example.com" }
 *   GET    /api/shares                               -> the people I shared my files and folders with
 *   DELETE /api/shares/:shareId                      -> revoke a share (file or folder), access refused right away
 *
 * Recipient (read only):
 *   GET    /api/shared-with-me                       -> the files and folders shared with me
 *   GET    /api/shared-with-me/folders/:folderId     -> what is inside a shared folder (or one of its subfolders)
 *   GET    /api/shared-with-me/:fileId/download      -> download a shared file (directly or inside a shared folder)
 */
import { Router } from 'express'
import {
  shareFile,
  shareFolder,
  listMyShares,
  revokeShare,
  listSharedWithMe,
  listFoldersSharedWithMe,
  getSharedFolderContent,
  downloadSharedFile
} from '../../services/share.service.js'
import { isUuid } from '../../services/folder.service.js'
import { getOwnerId } from '../../utils/owner.js'

function notFound (res, what) {
  return res.status(404).json({ error: true, message: `${what} not found` })
}

const router = Router()

// SHARE a file
router.post('/api/files/:fileId/shares', async (req, res, next) => {
  if (!isUuid(req.params.fileId)) return notFound(res, 'File')
  try {
    const share = await shareFile(getOwnerId(req), req.params.fileId, req.body?.email)
    if (!share) return notFound(res, 'File')
    res.status(201).json({ share })
  } catch (e) {
    next(e)
  }
})

// SHARE a folder
router.post('/api/folders/:folderId/shares', async (req, res, next) => {
  if (!isUuid(req.params.folderId)) return notFound(res, 'Folder')
  try {
    const share = await shareFolder(getOwnerId(req), req.params.folderId, req.body?.email)
    if (!share) return notFound(res, 'Folder')
    res.status(201).json({ share })
  } catch (e) {
    next(e)
  }
})

// LIST my shares
router.get('/api/shares', async (req, res, next) => {
  try {
    res.status(200).json({ shares: await listMyShares(getOwnerId(req)) })
  } catch (e) {
    next(e)
  }
})

// REVOKE a share
router.delete('/api/shares/:shareId', async (req, res, next) => {
  if (!isUuid(req.params.shareId)) return notFound(res, 'Share')
  try {
    const revoked = await revokeShare(getOwnerId(req), req.params.shareId)
    if (!revoked) return notFound(res, 'Share')
    res.status(204).end()
  } catch (e) {
    next(e)
  }
})

// FILES SHARED WITH ME
router.get('/api/shared-with-me', async (req, res, next) => {
  try {
    const userId = getOwnerId(req)
    const [files, folders] = await Promise.all([
      listSharedWithMe(userId),
      listFoldersSharedWithMe(userId)
    ])
    res.status(200).json({ files, folders })
  } catch (e) {
    next(e)
  }
})

// INSIDE a folder shared with me
router.get('/api/shared-with-me/folders/:folderId', async (req, res, next) => {
  if (!isUuid(req.params.folderId)) return notFound(res, 'Folder')
  try {
    const content = await getSharedFolderContent(getOwnerId(req), req.params.folderId)
    if (!content) return notFound(res, 'Folder')
    res.status(200).json(content)
  } catch (e) {
    next(e)
  }
})

// DOWNLOAD a file shared with me
router.get('/api/shared-with-me/:fileId/download', async (req, res, next) => {
  if (!isUuid(req.params.fileId)) return notFound(res, 'File')
  try {
    const file = await downloadSharedFile(getOwnerId(req), req.params.fileId)
    if (!file) return notFound(res, 'File')
    res.status(200)
    res.type(file.mimeType || 'application/octet-stream')
    res.attachment(file.name)
    res.send(file.content)
  } catch (e) {
    next(e)
  }
})

export default router
