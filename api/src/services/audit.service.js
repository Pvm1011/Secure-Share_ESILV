import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const logDir = path.resolve('logs')
const logFile = path.join(logDir, 'audit.json')
const alertsFile = path.join(logDir, 'alerts.json')

fs.mkdirSync(logDir, { recursive: true })
if (!fs.existsSync(logFile)) {
  fs.writeFileSync(logFile, '[]')
}
if (!fs.existsSync(alertsFile)) {
  fs.writeFileSync(alertsFile, '[]')
}

export const users = [
  {
    id: 1,
    name: 'Alice',
    email: 'alice@example.com',
    appointments: [
      { id: 101, date: '2026-12-01', doctor: 'Dr Martin' }
    ]
  },
  {
    id: 2,
    name: 'Bob',
    email: 'bob@example.com',
    appointments: []
  }
]

export function readLogs () {
  return JSON.parse(fs.readFileSync(logFile, 'utf8'))
}

export function readAlerts () {
  return JSON.parse(fs.readFileSync(alertsFile, 'utf8'))
}

export function writeAlerts (alerts) {
  fs.writeFileSync(alertsFile, JSON.stringify(alerts, null, 2))
}

export function addAuditLog (action, details = {}) {
  const logs = readLogs()

  const previousHash = logs.length
    ? logs[logs.length - 1].hash
    : 'GENESIS'

  const event = {
    timestamp: new Date().toISOString(),
    action,
    details,
    previousHash
  }

  event.hash = crypto
    .createHash('sha256')
    .update(JSON.stringify(event))
    .digest('hex')

  logs.push(event)

  fs.writeFileSync(logFile, JSON.stringify(logs, null, 2))

  return event
}

export function createNotification (userId, action, ioInstance = null) {
  const alert = {
    id: crypto.randomUUID(),
    userId,
    type: 'SECURITY_ALERT',
    action,
    message: 'Activité suspecte détectée',
    timestamp: new Date().toISOString(),
    isRead: false
  }

  const alerts = readAlerts()
  alerts.push(alert)
  writeAlerts(alerts)

  // Envoi de l'alerte en temps réel via Socket.io si disponible
  if (ioInstance) {
    ioInstance.emit('security_alert', alert)
  }

  return alert
}

export function recordSecurityAlert (userId, action, details = {}, ioInstance = null) {
  const alert = createNotification(userId, action, ioInstance)
  addAuditLog('SECURITY_ALERT', { ...details, userId, action, alertId: alert.id })
  return alert
}
