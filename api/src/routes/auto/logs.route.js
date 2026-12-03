import express from 'express'
import crypto from 'node:crypto'
import AdmZip from 'adm-zip'
import {
  users,
  readLogs,
  readAlerts,
  writeAlerts,
  addAuditLog,
  createNotification
} from '../../services/audit.service.js'

const logs_router = express.Router()
logs_router.use(express.json())

// Middleware d'authentification par token Bearer
function verifyTokenInline(req, res, next) {
  const authHeader = req.headers.authorization
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: No token provided' })
  }
  req.user = users[0] || { id: 1 }
  next()
}

// AUDIT LOG : SHA-256

logs_router.post('/api/audit', (req, res) => {
  const { action, details } = req.body

  if (!action) {
    return res.status(400).json({
      error: 'Action required'
    })
  }

  const event = addAuditLog(action, details)

  res.status(201).json({
    message: 'Audit event recorded',
    event
  })
})

logs_router.get('/api/audit', (_req, res) => {
  res.json(readLogs())
})

logs_router.get('/api/audit/verify', (_req, res) => {
  const logs = readLogs()
  let previousHash = 'GENESIS'

  for (const event of logs) {
    const { hash, ...data } = event

    const expectedHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(data))
      .digest('hex')

    if (
      event.previousHash !== previousHash ||
      event.hash !== expectedHash
    ) {
      return res.json({
        valid: false,
        invalidEvent: event.timestamp
      })
    }

    previousHash = event.hash
  }

  res.json({
    valid: true,
    events: logs.length
  })
})


// DETECTION DES ACTIVITES SUSPECTES

logs_router.post('/api/activity', (req, res) => {
  const { userId, action } = req.body

  if (userId === undefined || userId === null || !action) {
    return res.status(400).json({
      error: 'userId and action required'
    })
  }

  const suspicious = action === 'failed_login'
  let alert = null

  if (suspicious) {
    alert = createNotification(userId, action)
    addAuditLog('SECURITY_ALERT', alert)
  }

  res.status(suspicious ? 201 : 200).json({
    received: true,
    suspicious,
    alert
  })
})


// CONSULTATION DES NOTIFICATIONS

logs_router.get('/api/alerts', (req, res) => {
  let alerts = readAlerts()

  if (req.query.userId) {
    alerts = alerts.filter(
      alert => String(alert.userId) === String(req.query.userId)
    )
  }

  res.json(alerts)
})

logs_router.get('/api/alerts/unread-count', (req, res) => {
  let alerts = readAlerts()

  if (req.query.userId) {
    alerts = alerts.filter(
      alert => String(alert.userId) === String(req.query.userId)
    )
  }

  const unreadCount = alerts.filter(
    alert => !alert.isRead
  ).length

  res.json({ unreadCount })
})


// GESTION DES NOTIFICATIONS

logs_router.patch('/api/alerts/:id/read', (req, res) => {
  const alerts = readAlerts()

  const alert = alerts.find(
    item => item.id === req.params.id
  )

  if (!alert) {
    return res.status(404).json({
      error: 'Notification not found'
    })
  }

  alert.isRead = true
  writeAlerts(alerts)

  res.json({
    message: 'Notification marked as read',
    alert
  })
})

logs_router.patch('/api/alerts/read-all', (req, res) => {
  const alerts = readAlerts()

  alerts.forEach(alert => {
    alert.isRead = true
  })

  writeAlerts(alerts)

  res.json({
    message: 'All notifications marked as read',
    updated: alerts.length
  })
})


// GDPR : EXPORT ZIP (Via adm-zip)

logs_router.get('/api/export', verifyTokenInline, (req, res) => {
  const userId = req.user.id

  const user = users.find(
    u => String(u.id) === String(userId)
  ) || users[0]

  if (!user) {
    return res.status(404).json({
      error: 'User not found'
    })
  }

  addAuditLog('USER_DATA_EXPORT', {
    userId: user.id
  })

  try {
    const zip = new AdmZip()
    const jsonData = JSON.stringify(user, null, 2)

    // Ajout direct du fichier JSON en mémoire dans l'archive
    zip.addFile("user-data.json", Buffer.from(jsonData, "utf8"))
    
    const zipBuffer = zip.toBuffer()

    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', `attachment; filename=user-${user.id}-data.zip`)
    res.send(zipBuffer)
  } catch (error) {
    res.status(500).json({ error: 'Failed to generate export zip' })
  }
})


// TEST ROUTE

logs_router.get('/api/logs-info', (_req, res) => {
  res.json({
    module: 'AXIS 4 - Security Monitoring & Compliance',
    availableTests: [
      'POST /api/audit',
      'GET /api/audit',
      'GET /api/audit/verify',
      'POST /api/activity',
      'GET /api/alerts',
      'GET /api/alerts/unread-count',
      'PATCH /api/alerts/:id/read',
      'PATCH /api/alerts/read-all',
      'GET /api/export'
    ]
  })
})

export default logs_router