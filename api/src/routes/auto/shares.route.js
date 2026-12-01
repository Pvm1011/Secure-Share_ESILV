/**
 * Story 1 - Share a file with another user (FR-STO-05, FR-STO-07, FR-STO-08)
 *
 * Owner:
 *   POST   /api/files/:fileId/shares              -> share a clean file   body: { "email": "colleague@example.com" }
 *   GET    /api/shares                            -> the people I shared my files with
 *   DELETE /api/shares/:shareId                   -> revoke a share, access refused right away
 *
 * Recipient (read only):
 *   GET    /api/shared-with-me                    -> the files shared with me
 *   GET    /api/shared-with-me/:fileId/download   -> download one of them
 */
import { Router } from 'express'
import {
  shareFile,
  listMyShares,
  revokeShare,
  listSharedWithMe,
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
    res.status(200).json({ files: await listSharedWithMe(getOwnerId(req)) })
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
