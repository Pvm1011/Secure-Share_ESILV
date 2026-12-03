import { Router } from 'express'
import {
  listScans,
  listQuarantine,
  getFileForScan,
  getQuarantinedFile,
  saveScanResult,
  logAction,
  deleteFileRow,
  listActions
} from '../../services/scan.repository.js'
import { enqueueScan, getQueueSize } from '../../services/scan.queue.js'
import { deleteObject } from '../../config/storage.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const QUARANTINE = ['malicious', 'suspicious', 'error']

const router = Router()

function requireAdmin (req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({
      error: true,
      message: 'Admin only'
    })
  }

  next()
}

router.get('/api/scans', requireAdmin, async (req, res, next) => {
  try {
    const scans = await listScans()

    res.status(200).json({
      scans,
      waiting: getQueueSize()
    })
  } catch (err) {
    next(err)
  }
})

router.get('/api/quarantine', requireAdmin, async (req, res, next) => {
  try {
    const files = await listQuarantine()

    res.status(200).json({
      files
    })
  } catch (err) {
    next(err)
  }
})

router.post('/api/scans/:fileId', requireAdmin, async (req, res, next) => {
  const fileId = req.params.fileId

  if (!UUID.test(fileId)) {
    return res.status(400).json({
      error: true,
      message: 'Invalid file id'
    })
  }

  try {
    const file = await getFileForScan(fileId)

    if (!file) {
      return res.status(404).json({
        error: true,
        message: 'File not found'
      })
    }

    enqueueScan(fileId)

    res.status(202).json({
      message: 'Scan queued',
      fileId
    })
  } catch (err) {
    next(err)
  }
})

// Sends the error and returns null when the file cannot be released or deleted
async function findQuarantinedFile (req, res) {
  const fileId = req.params.fileId

  if (!UUID.test(fileId)) {
    res.status(400).json({
      error: true,
      message: 'Invalid file id'
    })
    return null
  }

  const file = await getQuarantinedFile(fileId)

  if (!file) {
    res.status(404).json({
      error: true,
      message: 'File not found'
    })
    return null
  }

  if (!QUARANTINE.includes(file.scan_status)) {
    res.status(409).json({
      error: true,
      message: 'File is not in quarantine'
    })
    return null
  }

  return file
}

router.get('/api/quarantine/actions', requireAdmin, async (req, res, next) => {
  try {
    const actions = await listActions()

    res.status(200).json({
      actions
    })
  } catch (err) {
    next(err)
  }
})

router.post('/api/quarantine/:fileId/release', requireAdmin, async (req, res, next) => {
  try {
    const file = await findQuarantinedFile(req, res)

    if (!file) {
      return
    }

    await saveScanResult(file.id, {
      status: 'clean',
      reason: 'Released by an admin',
      source: 'admin',
      malicious: 0,
      suspicious: 0
    })
    await logAction(file, 'release', req.user.id)

    res.status(200).json({
      message: 'File released',
      fileId: file.id
    })
  } catch (err) {
    next(err)
  }
})

router.delete('/api/quarantine/:fileId', requireAdmin, async (req, res, next) => {
  try {
    const file = await findQuarantinedFile(req, res)

    if (!file) {
      return
    }

    await deleteObject(file.storage_key)
    await deleteFileRow(file.id)
    await logAction(file, 'delete', req.user.id)

    res.status(204).end()
  } catch (err) {
    next(err)
  }
})

export default router
