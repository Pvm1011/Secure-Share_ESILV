/**
 * Unit tests for src/services/folder.service.js (FR-STO-03).
 * PostgreSQL and SeaweedFS are replaced by fakes.
 * Each test lists, in order, what the fake database answers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  createFolder,
  listFolders,
  getFolderContent,
  updateFolder,
  deleteFolder,
  folderExists,
  isUuid,
  FolderError
} from '../../src/services/folder.service.js'
import { query } from '../../src/config/db.js'
import { deleteObject } from '../../src/config/storage.js'

vi.mock('../../src/config/db.js', () => ({ query: vi.fn() }))
vi.mock('../../src/config/storage.js', () => ({
  putObject: vi.fn(),
  getObject: vi.fn(),
  deleteObject: vi.fn()
}))

const OWNER = 'demo-user'
const FOLDER = 'a1b2c3d4-0000-4000-8000-00000000f01d'
const PARENT = 'b2c3d4e5-0000-4000-8000-0000000000aa'
const CHILD = 'c3d4e5f6-0000-4000-8000-0000000000bb'

/** The fake database answers these results, one per query, in this order. */
function dbAnswers (...results) {
  for (const rows of results) {
    query.mockResolvedValueOnce({ rows })
  }
}

beforeEach(() => {
  query.mockReset()
  deleteObject.mockReset()
  deleteObject.mockResolvedValue({})
})

describe('isUuid', () => {
  it('accepts a UUID', () => {
    expect(isUuid(FOLDER)).toBe(true)
  })

  it('refuses anything else', () => {
    expect(isUuid('123')).toBe(false)
    expect(isUuid(null)).toBe(false)
  })
})

describe('folderExists', () => {
  it('is true for one of my folders', async () => {
    dbAnswers([{ id: FOLDER }])
    expect(await folderExists(OWNER, FOLDER)).toBe(true)
    expect(query.mock.calls[0][1]).toEqual([FOLDER, OWNER])
  })

  it('is false when the folder does not exist', async () => {
    dbAnswers([])
    expect(await folderExists(OWNER, FOLDER)).toBe(false)
  })

  it('is false for an id that is not a UUID, without asking the database', async () => {
    expect(await folderExists(OWNER, 'abc')).toBe(false)
    expect(query).not.toHaveBeenCalled()
  })
})

describe('createFolder', () => {
  it('creates a folder at the root', async () => {
    dbAnswers([], [{ id: FOLDER, name: 'Invoices', parent_id: null }])
    const folder = await createFolder(OWNER, { name: '  Invoices  ' })

    expect(folder.name).toBe('Invoices')
    const insertParams = query.mock.calls[1][1]
    expect(insertParams[1]).toBe(OWNER)
    expect(insertParams[2]).toBe('Invoices')
    expect(insertParams[3]).toBeNull()
  })

  it('creates a folder inside one of my folders', async () => {
    dbAnswers([{ id: PARENT }], [], [{ id: FOLDER, name: '2026', parent_id: PARENT }])
    const folder = await createFolder(OWNER, { name: '2026', parentId: PARENT })

    expect(folder.parent_id).toBe(PARENT)
    expect(query.mock.calls[2][1][3]).toBe(PARENT)
  })

  it('treats parentId "root" as the root', async () => {
    dbAnswers([], [{ id: FOLDER, parent_id: null }])
    await createFolder(OWNER, { name: 'A', parentId: 'root' })
    expect(query.mock.calls[1][1][3]).toBeNull()
  })

  it('refuses an empty name (400)', async () => {
    await expect(createFolder(OWNER, { name: ' ' })).rejects.toMatchObject({ status: 400 })
    expect(query).not.toHaveBeenCalled()
  })

  it('refuses a name with a slash (400)', async () => {
    await expect(createFolder(OWNER, { name: 'a/b' })).rejects.toBeInstanceOf(FolderError)
  })

  it('refuses a parent folder that does not exist (404)', async () => {
    dbAnswers([])
    await expect(createFolder(OWNER, { name: 'A', parentId: PARENT }))
      .rejects.toThrow('Parent folder not found')
  })

  it('refuses a name already used in the same place (409)', async () => {
    dbAnswers([{ '?column?': 1 }])
    await expect(createFolder(OWNER, { name: 'Invoices' })).rejects.toMatchObject({ status: 409 })
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('works when called without any data', async () => {
    await expect(createFolder(OWNER)).rejects.toMatchObject({ status: 400 })
  })
})

describe('listFolders', () => {
  it('returns all my folders', async () => {
    dbAnswers([{ id: FOLDER }, { id: PARENT }])
    const folders = await listFolders(OWNER)
    expect(folders).toHaveLength(2)
    expect(query.mock.calls[0][1]).toEqual([OWNER])
  })
})

describe('getFolderContent', () => {
  it('returns the folder with its subfolders and files', async () => {
    dbAnswers(
      [{ id: FOLDER, name: 'Invoices' }],
      [{ id: CHILD, name: '2026' }],
      [{ id: 'file-1', original_name: 'a.pdf' }]
    )
    const content = await getFolderContent(OWNER, FOLDER)

    expect(content.folder.name).toBe('Invoices')
    expect(content.folders).toHaveLength(1)
    expect(content.files).toHaveLength(1)
    expect(query.mock.calls[2][1]).toEqual([FOLDER, OWNER])
  })

  it('returns null when the folder does not exist', async () => {
    dbAnswers([])
    expect(await getFolderContent(OWNER, FOLDER)).toBeNull()
    expect(query).toHaveBeenCalledTimes(1)
  })
})

describe('updateFolder', () => {
  const existing = { id: FOLDER, name: 'Invoices', parent_id: null }

  it('renames a folder', async () => {
    dbAnswers([existing], [], [{ ...existing, name: 'Bills' }])
    const folder = await updateFolder(OWNER, FOLDER, { name: 'Bills' })

    expect(folder.name).toBe('Bills')
    expect(query.mock.calls[2][1]).toEqual([FOLDER, OWNER, 'Bills', null])
  })

  it('moves a folder into another folder', async () => {
    dbAnswers(
      [existing], // the folder
      [{ id: PARENT }], // the new parent exists
      [{ id: FOLDER }, { id: CHILD }], // the folder and its subfolders
      [], // name is free in the new place
      [{ ...existing, parent_id: PARENT }]
    )
    const folder = await updateFolder(OWNER, FOLDER, { parentId: PARENT })

    expect(folder.parent_id).toBe(PARENT)
    expect(query.mock.calls[4][1]).toEqual([FOLDER, OWNER, 'Invoices', PARENT])
  })

  it('moves a folder back to the root', async () => {
    dbAnswers([{ ...existing, parent_id: PARENT }], [], [existing])
    const folder = await updateFolder(OWNER, FOLDER, { parentId: null })

    expect(folder.parent_id).toBeNull()
    expect(query.mock.calls[2][1][3]).toBeNull()
  })

  it('refuses to move a folder into one of its subfolders (400)', async () => {
    dbAnswers([existing], [{ id: CHILD }], [{ id: FOLDER }, { id: CHILD }])
    await expect(updateFolder(OWNER, FOLDER, { parentId: CHILD }))
      .rejects.toMatchObject({ status: 400 })
  })

  it('refuses to move a folder into itself (400)', async () => {
    dbAnswers([existing], [existing], [{ id: FOLDER }])
    await expect(updateFolder(OWNER, FOLDER, { parentId: FOLDER }))
      .rejects.toMatchObject({ status: 400 })
  })

  it('refuses a parent folder that does not exist (404)', async () => {
    dbAnswers([existing], [])
    await expect(updateFolder(OWNER, FOLDER, { parentId: PARENT }))
      .rejects.toMatchObject({ status: 404 })
  })

  it('refuses a name already used in the same place (409)', async () => {
    dbAnswers([existing], [{ '?column?': 1 }])
    await expect(updateFolder(OWNER, FOLDER, { name: 'Taken' }))
      .rejects.toMatchObject({ status: 409 })
  })

  it('refuses an invalid new name (400)', async () => {
    dbAnswers([existing])
    await expect(updateFolder(OWNER, FOLDER, { name: '' }))
      .rejects.toMatchObject({ status: 400 })
  })

  it('refuses a request with nothing to change (400)', async () => {
    await expect(updateFolder(OWNER, FOLDER, {})).rejects.toMatchObject({ status: 400 })
    await expect(updateFolder(OWNER, FOLDER)).rejects.toMatchObject({ status: 400 })
    expect(query).not.toHaveBeenCalled()
  })

  it('returns null when the folder does not exist', async () => {
    dbAnswers([])
    expect(await updateFolder(OWNER, FOLDER, { name: 'X' })).toBeNull()
  })
})

describe('deleteFolder', () => {
  const existing = { id: FOLDER, name: 'Invoices', parent_id: null }

  it('deletes an empty folder', async () => {
    dbAnswers([existing], [{ id: FOLDER }], [], [])
    expect(await deleteFolder(OWNER, FOLDER)).toBe(true)

    const lastQuery = query.mock.calls[3]
    expect(lastQuery[0]).toContain('DELETE FROM folders')
    expect(lastQuery[1]).toEqual([FOLDER, OWNER])
    expect(deleteObject).not.toHaveBeenCalled()
  })

  it('refuses to delete a folder that contains files (409)', async () => {
    dbAnswers([existing], [{ id: FOLDER }], [{ id: 'file-1', storage_key: 'demo-user/file-1' }])
    await expect(deleteFolder(OWNER, FOLDER)).rejects.toMatchObject({ status: 409 })
    expect(deleteObject).not.toHaveBeenCalled()
  })

  it('refuses to delete a folder that contains subfolders (409)', async () => {
    dbAnswers([existing], [{ id: FOLDER }, { id: CHILD }], [])
    await expect(deleteFolder(OWNER, FOLDER)).rejects.toMatchObject({ status: 409 })
  })

  it('with force, deletes the files inside (storage + database) and the folder', async () => {
    dbAnswers(
      [existing],
      [{ id: FOLDER }, { id: CHILD }],
      [
        { id: 'file-1', storage_key: 'demo-user/file-1' },
        { id: 'file-2', storage_key: 'demo-user/file-2' }
      ],
      [], // delete files
      [] // delete folder
    )
    expect(await deleteFolder(OWNER, FOLDER, { force: true })).toBe(true)

    expect(deleteObject).toHaveBeenCalledWith('demo-user/file-1')
    expect(deleteObject).toHaveBeenCalledWith('demo-user/file-2')
    expect(query.mock.calls[3][0]).toContain('DELETE FROM files')
    expect(query.mock.calls[3][1]).toEqual([OWNER, ['file-1', 'file-2']])
    expect(query.mock.calls[4][0]).toContain('DELETE FROM folders')
  })

  it('keeps the files in the database if the storage fails', async () => {
    dbAnswers([existing], [{ id: FOLDER }], [{ id: 'file-1', storage_key: 'demo-user/file-1' }])
    deleteObject.mockRejectedValueOnce(new Error('storage down'))

    await expect(deleteFolder(OWNER, FOLDER, { force: true })).rejects.toThrow('storage down')
    expect(query).toHaveBeenCalledTimes(3)
  })

  it('returns false when the folder does not exist', async () => {
    dbAnswers([])
    expect(await deleteFolder(OWNER, FOLDER)).toBe(false)
  })
})
