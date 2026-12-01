/**
 * Integration tests for the Folders API (full CRUD, FR-STO-03).
 * The service (database + SeaweedFS) is replaced by fakes (vi.mock),
 * so these tests run without Docker, including in the CI.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import router from '../src/routes/auto/folders.route.js'
import {
  listFolders,
  getFolderContent,
  createFolder,
  updateFolder,
  deleteFolder,
  FolderError
} from '../src/services/folder.service.js'
import { errorHandler } from '../src/utils/errorHandler.js'

vi.mock('../src/services/folder.service.js', async (importOriginal) => {
  const original = await importOriginal()
  return {
    isUuid: original.isUuid,
    FolderError: original.FolderError,
    listFolders: vi.fn(),
    getFolderContent: vi.fn(),
    createFolder: vi.fn(),
    updateFolder: vi.fn(),
    deleteFolder: vi.fn()
  }
})

const ID = 'a1b2c3d4-0000-4000-8000-00000000f01d'
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'

const app = express()
app.use(express.json())
// In the real app, the authenticate middleware (axis 1) sets req.user from the login token
app.use((req, res, next) => {
  req.user = { id: 'test-owner' }
  next()
})
app.use(router)
app.use(errorHandler)

beforeEach(() => {
  vi.clearAllMocks()
  listFolders.mockResolvedValue([{ id: ID, name: 'Invoices', parent_id: null }])
  getFolderContent.mockImplementation(async (_owner, id) => (
    id === ID ? { folder: { id: ID, name: 'Invoices' }, folders: [], files: [] } : null
  ))
  createFolder.mockImplementation(async (_owner, { name, parentId }) => ({ id: ID, name, parent_id: parentId ?? null }))
  updateFolder.mockImplementation(async (_owner, id, changes) => (id === ID ? { id: ID, name: changes.name ?? 'Invoices' } : null))
  deleteFolder.mockImplementation(async (_owner, id) => id === ID)
})

describe('GET /api/folders', () => {
  it('returns the list of my folders', async () => {
    const res = await request(app).get('/api/folders')
    expect(res.status).toBe(200)
    expect(Array.isArray(res.body.folders)).toBe(true)
    expect(listFolders).toHaveBeenCalledWith('test-owner')
  })

  it('returns 500 when the database fails', async () => {
    listFolders.mockRejectedValueOnce(new Error('db down'))
    const res = await request(app).get('/api/folders')
    expect(res.status).toBe(500)
  })
})

describe('GET /api/folders/:id', () => {
  it('returns the folder with its content', async () => {
    const res = await request(app).get(`/api/folders/${ID}`)
    expect(res.status).toBe(200)
    expect(res.body.folder.name).toBe('Invoices')
    expect(res.body.folders).toEqual([])
    expect(res.body.files).toEqual([])
  })

  it('returns 404 for an unknown folder', async () => {
    const res = await request(app).get(`/api/folders/${UNKNOWN_ID}`)
    expect(res.status).toBe(404)
    expect(res.body.error).toBe(true)
  })

  it('returns 404 for an id that is not a UUID, without asking the database', async () => {
    const res = await request(app).get('/api/folders/123')
    expect(res.status).toBe(404)
    expect(getFolderContent).not.toHaveBeenCalled()
  })

  it('returns 500 when the database fails', async () => {
    getFolderContent.mockRejectedValueOnce(new Error('db down'))
    const res = await request(app).get(`/api/folders/${ID}`)
    expect(res.status).toBe(500)
  })
})

describe('POST /api/folders', () => {
  it('creates a folder and returns 201', async () => {
    const res = await request(app).post('/api/folders').send({ name: 'Invoices' })
    expect(res.status).toBe(201)
    expect(res.body.folder).toHaveProperty('id')
    expect(createFolder).toHaveBeenCalledWith('test-owner', { name: 'Invoices', parentId: undefined })
  })

  it('creates a subfolder', async () => {
    const res = await request(app).post('/api/folders').send({ name: '2026', parentId: ID })
    expect(res.status).toBe(201)
    expect(res.body.folder.parent_id).toBe(ID)
  })

  it('returns the status chosen by the service (400 invalid name)', async () => {
    createFolder.mockRejectedValueOnce(new FolderError(400, 'name is required'))
    const res = await request(app).post('/api/folders').send({})
    expect(res.status).toBe(400)
    expect(res.body.message).toBe('name is required')
  })

  it('returns 409 when the name is already used', async () => {
    createFolder.mockRejectedValueOnce(new FolderError(409, 'A folder with this name already exists here'))
    const res = await request(app).post('/api/folders').send({ name: 'Invoices' })
    expect(res.status).toBe(409)
  })
})

describe('PUT /api/folders/:id', () => {
  it('renames a folder', async () => {
    const res = await request(app).put(`/api/folders/${ID}`).send({ name: 'Bills' })
    expect(res.status).toBe(200)
    expect(res.body.folder.name).toBe('Bills')
    expect(updateFolder).toHaveBeenCalledWith('test-owner', ID, { name: 'Bills', parentId: undefined })
  })

  it('moves a folder', async () => {
    const res = await request(app).put(`/api/folders/${ID}`).send({ parentId: null })
    expect(res.status).toBe(200)
    expect(updateFolder).toHaveBeenCalledWith('test-owner', ID, { name: undefined, parentId: null })
  })

  it('returns 404 for an unknown folder', async () => {
    const res = await request(app).put(`/api/folders/${UNKNOWN_ID}`).send({ name: 'X' })
    expect(res.status).toBe(404)
  })

  it('returns 400 when moving a folder into its own subfolder', async () => {
    updateFolder.mockRejectedValueOnce(new FolderError(400, 'A folder cannot be moved into itself or one of its subfolders'))
    const res = await request(app).put(`/api/folders/${ID}`).send({ parentId: UNKNOWN_ID })
    expect(res.status).toBe(400)
  })
})

describe('DELETE /api/folders/:id', () => {
  it('deletes an empty folder and returns 204', async () => {
    const res = await request(app).delete(`/api/folders/${ID}`)
    expect(res.status).toBe(204)
    expect(deleteFolder).toHaveBeenCalledWith('test-owner', ID, { force: false })
  })

  it('returns 409 when the folder is not empty', async () => {
    deleteFolder.mockRejectedValueOnce(new FolderError(409, 'Folder is not empty: add ?force=true to delete it with everything inside'))
    const res = await request(app).delete(`/api/folders/${ID}`)
    expect(res.status).toBe(409)
    expect(res.body.message).toContain('force=true')
  })

  it('deletes everything inside with ?force=true', async () => {
    const res = await request(app).delete(`/api/folders/${ID}?force=true`)
    expect(res.status).toBe(204)
    expect(deleteFolder).toHaveBeenCalledWith('test-owner', ID, { force: true })
  })

  it('returns 404 for an unknown folder', async () => {
    const res = await request(app).delete(`/api/folders/${UNKNOWN_ID}`)
    expect(res.status).toBe(404)
  })
})
