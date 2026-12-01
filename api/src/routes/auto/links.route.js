/**
 * SCRUM-26 - Share links (FR-STO-06)
 *
 * Owner (logged-in user):
 *   POST   /api/files/:fileId/links          -> create a link for one of my clean files       SCRUM-26
 *          body: { "expiresInDays"?: 1-30 (default 7), "password"?: "...", "maxDownloads"?: 1-1000 }
 *   GET    /api/links                        -> my active links (?all=true: also the old ones) SCRUM-28
 *   DELETE /api/links/:linkId                -> revoke a link, access refused right away       SCRUM-27
 *
 * Public (no account, used by the /s/<token> page of the website):
 *   GET  /api/public/links/:token            -> file name, size, expiration, password needed?
 *   POST /api/public/links/:token/download   -> the decrypted file   body: { "password"?: "..." }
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

const router = Router()

// CREATE a link
router.post('/api/files/:fileId/links', async (req, res, next) => {
  if (!isUuid(req.params.fileId)) {
    return res.status(404).json({ error: true, message: 'File not found' })
  }
  try {
    const link = await createLink(getOwnerId(req), req.params.fileId, req.body || {})
    if (!link) return res.status(404).json({ error: true, message: 'File not found' })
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
    const revoked = await revokeLink(getOwnerId(req), req.params.linkId)
    if (!revoked) return res.status(404).json({ error: true, message: 'Link not found' })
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

// PUBLIC: download the file (POST so that the password is never in the address)
router.post('/api/public/links/:token/download', async (req, res, next) => {
  try {
    const file = await downloadWithLink(req.params.token, req.body?.password)
    res.status(200)
    res.type(file.mimeType || 'application/octet-stream')
    res.attachment(file.name)
    res.send(file.content)
  } catch (e) {
    next(e)
  }
})

export default router
