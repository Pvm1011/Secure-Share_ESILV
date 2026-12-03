import { createServer } from 'node:http'
import { Server } from 'socket.io'
import { signingKey } from './auth/session.js'
import app from './app.js'
import { initDb } from './db/init.js'
import { ensureBucket } from './config/storage.js'
import { getMasterKey } from './utils/crypto.js'
import { initScansTable } from './services/scan.repository.js'
import { resumePendingScans } from './services/scan.queue.js'
import { initShareLinksTable } from './services/link.service.js'
import { initFileSharesTable } from './services/share.service.js'

const PORT = process.env.PORT || 3000

// Création du serveur HTTP et de l'instance Socket.io
const server = createServer(app)
const io = new Server(server, {
  cors: {
    origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    methods: ['GET', 'POST']
  }
})

// Rendre `io` accessible partout via Express
app.set('io', io)

io.on('connection', (socket) => {
  console.log('[socket] Client connected:', socket.id)

  socket.on('disconnect', () => {
    console.log('[socket] Client disconnected:', socket.id)
  })
})

// SCRUM-14: never start without a valid encryption key
try {
  signingKey()
  getMasterKey()
} catch (err) {
  console.error(`[init] ${err.message}`)
  process.exit(1)
}

async function initWithRetry (retries = 15) {
  for (let i = 1; i <= retries; i++) {
    try {
      await initDb()
      await initScansTable()
      await initShareLinksTable()
      await initFileSharesTable()
      await ensureBucket()
      console.log('[init] database and storage ready')

      const pending = await resumePendingScans()
      console.log('[scan] ' + pending + ' pending file(s) queued')
      return
    } catch (err) {
      console.log(`[init] attempt ${i}/${retries} failed: ${err.message}`)
      await new Promise(resolve => setTimeout(resolve, 2000))
    }
  }
  console.error('[init] could not reach the database or the storage')
}

server.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`)
  initWithRetry()
})
