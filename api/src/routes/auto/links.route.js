/**
 * SCRUM-26 - Share links (FR-STO-06)
 */
import { Router } from 'express'
import {
  createLink,
  listLinks,
  revokeLink,
  getLinkInfo,
  downloadWithLink
} from '../../services/link.service.js'
import { isUuid } from '../../services/folder.service.js'
import { getOwnerId } from '../../utils/owner.js'
import { addAuditLog } from '../../services/audit.service.js'

const router = Router()

// CREATE a link
router.post('/api/files/:fileId/links', async (req, res, next) => {
  if (!isUuid(req.params.fileId)) {
    return res.status(404).json({ error: true, message: 'File not found' })
  }
  try {
    const ownerId = getOwnerId(req)
    const link = await createLink(ownerId, req.params.fileId, req.body || {})
    if (!link) return res.status(404).json({ error: true, message: 'File not found' })
    addAuditLog('LINK_CREATE', { linkId: link.id, fileId: req.params.fileId, ownerId })
    res.status(201).json({ link })
  } catch (e) {
    next(e)
  }
})

// READ my links (SCRUM-28)
router.get('/api/links', async (req, res, next) => {
  try {
    const links = await listLinks(getOwnerId(req), { all: req.query.all === 'true' })
    res.status(200).json({ links })
  } catch (e) {
    next(e)
  }
})

// REVOKE a link (SCRUM-27)
router.delete('/api/links/:linkId', async (req, res, next) => {
  if (!isUuid(req.params.linkId)) {
    return res.status(404).json({ error: true, message: 'Link not found' })
  }
  try {
    const ownerId = getOwnerId(req)
    const revoked = await revokeLink(ownerId, req.params.linkId)
    if (!revoked) return res.status(404).json({ error: true, message: 'Link not found' })
    addAuditLog('LINK_REVOKE', { linkId: req.params.linkId, ownerId })
    res.status(204).end()
  } catch (e) {
    next(e)
  }
})

// PUBLIC: what is behind this link?
router.get('/api/public/links/:token', async (req, res, next) => {
  try {
    const info = await getLinkInfo(req.params.token)
    res.status(200).json({ link: info })
  } catch (e) {
    next(e)
  }
})

// PUBLIC: download the file
router.post('/api/public/links/:token/download', async (req, res, next) => {
  try {
    const file = await downloadWithLink(req.params.token, req.body?.password)
    addAuditLog('PUBLIC_LINK_DOWNLOAD', { tokenPrefix: req.params.token.slice(0, 8), fileName: file.name })
    res.status(200)
    res.type(file.mimeType || 'application/octet-stream')
    res.attachment(file.name)
    res.send(file.content)
  } catch (e) {
    next(e)
  }
})

export default router
