/**
 * Express app configuration.
 * Responsibilities:
 *  - CORS (lets the React site on port 3000 call the API)
 *  - Base routes (/, /health)
 *  - Auto-mount all routers in src/routes/auto/*.route.js
 *  - Global error handler (consistent JSON for errors)
 */
import express from 'express'
import { authenticate } from './auth/session.js'
import cors from 'cors'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { errorHandler } from './utils/errorHandler.js'

import axis4_router from './routes/manual/axis4.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const app = express()

app.use(cors({ origin: process.env.CORS_ORIGIN || 'http://localhost:3000' }))
app.use(express.json())

// Simple root + health endpoints
//app.get('/', (_req, res) => res.json({ ok: true, message: 'Hello from CI/CD demo 👋' }))
//app.get('/health', (_req, res) => res.status(200).send('OK'))

app.use('/axis4', axis4_router)

// Axis 1: every private route needs a valid login token (JWT).
// /api/auth (register, login) and /api/public (share links opened by people
// without an account) stay open on purpose.
app.use(['/api/files', '/api/folders', '/api/links', '/api/shares', '/api/shared-with-me', '/api/scans', '/api/quarantine'], authenticate)

// Auto-mount all routers placed under src/routes/auto
const autoDir = path.join(__dirname, 'routes', 'auto')
if (fs.existsSync(autoDir)) {
  const files = fs.readdirSync(autoDir).filter(f => f.endsWith('.route.js'))
  for (const f of files) {
    const full = path.join(autoDir, f)
    const mod = await import(pathToFileURL(full).href)
    const router = mod.default || mod
    if (router) app.use('/', router)
  }
}

// Global error middleware last
app.use(errorHandler)

export default app
