import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import fs from 'node:fs'
import path from 'node:path'
import logsRouter from '../src/routes/auto/logs.route.js'
import { addAuditLog, readLogs } from '../src/services/audit.service.js'

const app = express()
app.use(express.json())
app.use(logsRouter)

// Nettoyage des fichiers de logs avant/après les tests pour éviter les interférences
const logDir = path.resolve('logs')
const logFile = path.join(logDir, 'audit.json')
const alertsFile = path.join(logDir, 'alerts.json')

beforeEach(() => {
  if (fs.existsSync(logFile)) fs.writeFileSync(logFile, '[]')
  if (fs.existsSync(alertsFile)) fs.writeFileSync(alertsFile, '[]')
})

afterEach(() => {
  if (fs.existsSync(logFile)) fs.writeFileSync(logFile, '[]')
  if (fs.existsSync(alertsFile)) fs.writeFileSync(alertsFile, '[]')
})

describe('AXIS 4 - Audit & Logs API', () => {
  it('records an audit event with POST /api/audit', async () => {
    const res = await request(app)
      .post('/api/audit')
      .send({ action: 'TEST_ACTION', details: { foo: 'bar' } })

    expect(res.status).toBe(201)
    expect(res.body).toHaveProperty('message', 'Audit event recorded')
    expect(res.body.event).toHaveProperty('hash')
    expect(res.body.event.previousHash).toBe('GENESIS')
  })

  it('verifies the SHA-256 chain integrity successfully with GET /api/audit/verify', async () => {
    // Ajouter quelques logs via le service
    addAuditLog('ACTION_1', { data: 1 })
    addAuditLog('ACTION_2', { data: 2 })

    const res = await request(app).get('/api/audit/verify')

    expect(res.status).toBe(200)
    expect(res.body.valid).toBe(true)
    expect(res.body.events).toBe(2)
  })

  it('detects suspicious activity and creates an alert with POST /api/activity', async () => {
    const res = await request(app)
      .post('/api/activity')
      .send({ userId: 1, action: 'failed_login' })

    expect(res.status).toBe(201)
    expect(res.body.suspicious).toBe(true)
    expect(res.body.alert).toHaveProperty('id')

    // Vérifier que l'alerte est bien récupérable
    const alertsRes = await request(app).get('/api/alerts')
    expect(alertsRes.status).toBe(200)
    expect(alertsRes.body).toHaveLength(1)
  })

  it('marks an alert as read with PATCH /api/alerts/:id/read', async () => {
    // Créer d'abord une activité suspecte pour générer une alerte
    const actRes = await request(app)
      .post('/api/activity')
      .send({ userId: 1, action: 'failed_login' })

    const alertId = actRes.body.alert.id

    // Marquer comme lue
    const patchRes = await request(app).patch(`/api/alerts/${alertId}/read`)
    expect(patchRes.status).toBe(200)
    expect(patchRes.body.alert.isRead).toBe(true)

    // Vérifier le compteur de non-lus
    const countRes = await request(app).get('/api/alerts/unread-count')
    expect(countRes.status).toBe(200)
    expect(countRes.body.unreadCount).toBe(0)
  })
})