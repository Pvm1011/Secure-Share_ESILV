/**
 * Unit tests for src/services/share.service.js (FR-STO-05 and FR-STO-07):
 * sharing a file (SCRUM-25) or a whole folder with another user.
 * PostgreSQL and the file download are replaced by fakes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  shareFile,
  shareFolder,
  listMyShares,
  revokeShare,
  listSharedWithMe,
  listFoldersSharedWithMe,
  getSharedFolderContent,
  downloadSharedFile,
  initFileSharesTable,
  ShareError
} from '../../src/services/share.service.js'
import { query } from '../../src/config/db.js'
import { downloadFile, QuarantineError } from '../../src/services/file.service.js'

vi.mock('../../src/config/db.js', () => ({ query: vi.fn() }))
vi.mock('../../src/services/file.service.js', async (importOriginal) => {
  const original = await importOriginal()
  return {
    QuarantineError: original.QuarantineError,
    downloadFile: vi.fn()
  }
})

const OWNER = 'a1a1a1a1-0000-4000-8000-000000000001'
const BOB = { id: 'b2b2b2b2-0000-4000-8000-000000000002', username: 'bob', email: 'bob@example.test' }
const FILE_ID = '3f2c1a9e-8b7d-4c6e-9f10-1234567890ab'
const SHARE_ID = 'c3c3c3c3-0000-4000-8000-000000000003'
const FOLDER_ID = 'd4d4d4d4-0000-4000-8000-000000000004'
const SUB_ID = 'e5e5e5e5-0000-4000-8000-000000000005'

/** The fake database answers these results, one per query, in this order. */
function dbAnswers (...results) {
  for (const rows of results) {
    query.mockResolvedValueOnce({ rows })
  }
}

const cleanFile = { id: FILE_ID, original_name: 'report.pdf', scan_status: 'clean' }

beforeEach(() => {
  query.mockReset()
  downloadFile.mockReset()
})

describe('initFileSharesTable', () => {
  it('creates the two tables, deleted with their file, folder or user', async () => {
    dbAnswers([], [])
    await initFileSharesTable()
    const fileSql = query.mock.calls[0][0]
    expect(fileSql).toContain('CREATE TABLE IF NOT EXISTS file_shares')
    expect(fileSql).toContain('REFERENCES files(id) ON DELETE CASCADE')
    expect(fileSql).toContain('REFERENCES users(id) ON DELETE CASCADE')
    expect(fileSql).toContain('UNIQUE (file_id, recipient_id)')
    const folderSql = query.mock.calls[1][0]
    expect(folderSql).toContain('CREATE TABLE IF NOT EXISTS folder_shares')
    expect(folderSql).toContain('REFERENCES folders(id) ON DELETE CASCADE')
    expect(folderSql).toContain('UNIQUE (folder_id, recipient_id)')
  })
})

describe('shareFile', () => {
  it('shares my clean file with a colleague', async () => {
    dbAnswers([cleanFile], [BOB], [{ id: SHARE_ID, file_id: FILE_ID }])
    const share = await shareFile(OWNER, FILE_ID, '  Bob@Example.TEST ')

    expect(share.recipient).toEqual({ username: 'bob', email: 'bob@example.test' })
    expect(share.file_name).toBe('report.pdf')
    expect(query.mock.calls[0][1]).toEqual([FILE_ID, OWNER])
    expect(query.mock.calls[1][1]).toEqual(['bob@example.test'])
    const insert = query.mock.calls[2][1]
    expect(insert.slice(1)).toEqual([FILE_ID, OWNER, BOB.id])
  })

  it('refuses an invalid email (400) before asking the database', async () => {
    await expect(shareFile(OWNER, FILE_ID, 'not-an-email')).rejects.toMatchObject({ status: 400 })
    await expect(shareFile(OWNER, FILE_ID)).rejects.toBeInstanceOf(ShareError)
    expect(query).not.toHaveBeenCalled()
  })

  it('returns null when the file does not exist or is not mine', async () => {
    dbAnswers([])
    expect(await shareFile(OWNER, FILE_ID, BOB.email)).toBeNull()
  })

  it('refuses a file that is not clean (FR-THR-05)', async () => {
    dbAnswers([{ ...cleanFile, scan_status: 'pending' }])
    await expect(shareFile(OWNER, FILE_ID, BOB.email)).rejects.toBeInstanceOf(QuarantineError)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('refuses an email that has no account (404)', async () => {
    dbAnswers([cleanFile], [])
    await expect(shareFile(OWNER, FILE_ID, 'nobody@example.test')).rejects.toMatchObject({ status: 404 })
  })

  it('refuses to share with myself (400)', async () => {
    dbAnswers([cleanFile], [{ ...BOB, id: OWNER }])
    await expect(shareFile(OWNER, FILE_ID, BOB.email)).rejects.toMatchObject({ status: 400 })
  })

  it('refuses to share twice with the same person (409)', async () => {
    dbAnswers([cleanFile], [BOB])
    query.mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }))
    await expect(shareFile(OWNER, FILE_ID, BOB.email)).rejects.toMatchObject({ status: 409 })
  })

  it('lets other database errors go up (500)', async () => {
    dbAnswers([cleanFile], [BOB])
    query.mockRejectedValueOnce(new Error('db down'))
    await expect(shareFile(OWNER, FILE_ID, BOB.email)).rejects.toThrow('db down')
  })
})

describe('shareFolder', () => {
  it('shares my folder with a colleague', async () => {
    dbAnswers([{ id: FOLDER_ID, name: 'Invoices' }], [BOB], [{ id: SHARE_ID, folder_id: FOLDER_ID }])
    const share = await shareFolder(OWNER, FOLDER_ID, 'bob@example.test')

    expect(share.folder_name).toBe('Invoices')
    expect(share.recipient.email).toBe('bob@example.test')
    expect(query.mock.calls[0][1]).toEqual([FOLDER_ID, OWNER])
    expect(query.mock.calls[2][0]).toContain('INSERT INTO folder_shares')
    expect(query.mock.calls[2][1].slice(1)).toEqual([FOLDER_ID, OWNER, BOB.id])
  })

  it('returns null when the folder does not exist or is not mine', async () => {
    dbAnswers([])
    expect(await shareFolder(OWNER, FOLDER_ID, BOB.email)).toBeNull()
  })

  it('refuses an invalid email (400)', async () => {
    await expect(shareFolder(OWNER, FOLDER_ID, 'nope')).rejects.toMatchObject({ status: 400 })
    expect(query).not.toHaveBeenCalled()
  })

  it('refuses to share twice with the same person (409)', async () => {
    dbAnswers([{ id: FOLDER_ID, name: 'Invoices' }], [BOB])
    query.mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }))
    await expect(shareFolder(OWNER, FOLDER_ID, BOB.email)).rejects.toThrow('This folder is already shared')
  })
})

describe('listMyShares', () => {
  it('returns my file and folder shares, newest first', async () => {
    dbAnswers(
      [{ id: 'share-file', type: 'file', created_at: '2026-12-01T10:00:00Z' }],
      [{ id: 'share-folder', type: 'folder', created_at: '2026-12-01T11:00:00Z' }]
    )
    const shares = await listMyShares(OWNER)
    expect(shares.map(s => s.id)).toEqual(['share-folder', 'share-file'])
    expect(query.mock.calls[0][1]).toEqual([OWNER])
    expect(query.mock.calls[1][1]).toEqual([OWNER])
  })
})

describe('revokeShare', () => {
  it('revokes one of my shares (FR-STO-07)', async () => {
    dbAnswers([{ id: SHARE_ID }])
    expect(await revokeShare(OWNER, SHARE_ID)).toBe(true)
    expect(query.mock.calls[0][0]).toContain('DELETE FROM file_shares')
    expect(query.mock.calls[0][1]).toEqual([SHARE_ID, OWNER])
  })

  it('revokes a folder share too', async () => {
    dbAnswers([], [{ id: SHARE_ID }])
    expect(await revokeShare(OWNER, SHARE_ID)).toBe(true)
    expect(query.mock.calls[1][0]).toContain('DELETE FROM folder_shares')
    expect(query.mock.calls[1][1]).toEqual([SHARE_ID, OWNER])
  })

  it('returns false when the share does not exist or is not mine', async () => {
    dbAnswers([], [])
    expect(await revokeShare(OWNER, SHARE_ID)).toBe(false)
  })
})

describe('listSharedWithMe', () => {
  it('returns the files shared with me and who shared them', async () => {
    dbAnswers([{ id: FILE_ID, original_name: 'report.pdf', owner_username: 'alice' }])
    const files = await listSharedWithMe(BOB.id)
    expect(files[0].owner_username).toBe('alice')
    expect(query.mock.calls[0][1]).toEqual([BOB.id])
  })
})

describe('listFoldersSharedWithMe', () => {
  it('returns the folders shared with me and who shared them', async () => {
    dbAnswers([{ id: FOLDER_ID, name: 'Invoices', owner_username: 'alice' }])
    const folders = await listFoldersSharedWithMe(BOB.id)
    expect(folders[0].name).toBe('Invoices')
    expect(query.mock.calls[0][1]).toEqual([BOB.id])
  })
})

describe('getSharedFolderContent', () => {
  it('shows what is inside a folder shared with me', async () => {
    dbAnswers(
      [{ owner_id: OWNER }], // access check
      [{ id: FOLDER_ID, name: 'Invoices' }],
      [{ id: SUB_ID, name: '2026' }],
      [{ id: FILE_ID, original_name: 'report.pdf' }]
    )
    const content = await getSharedFolderContent(BOB.id, FOLDER_ID)

    expect(content.folder.name).toBe('Invoices')
    expect(content.folders).toHaveLength(1)
    expect(content.files).toHaveLength(1)
    expect(query.mock.calls[0][0]).toContain('WITH RECURSIVE ancestors')
    expect(query.mock.calls[0][1]).toEqual([FOLDER_ID, BOB.id])
    expect(query.mock.calls[3][1]).toEqual([FOLDER_ID, OWNER])
  })

  it('works for a subfolder of a shared folder (the check looks at the parents)', async () => {
    dbAnswers([{ owner_id: OWNER }], [{ id: SUB_ID }], [], [])
    expect(await getSharedFolderContent(BOB.id, SUB_ID)).not.toBeNull()
  })

  it('returns null when the folder is not shared with me', async () => {
    dbAnswers([])
    expect(await getSharedFolderContent(BOB.id, FOLDER_ID)).toBeNull()
    expect(query).toHaveBeenCalledTimes(1)
  })
})

describe('downloadSharedFile', () => {
  const file = { name: 'report.pdf', mimeType: 'application/pdf', content: Buffer.from('pdf') }

  it('downloads a file shared with me, with the checks of the owner download', async () => {
    dbAnswers([{ owner_id: OWNER }])
    downloadFile.mockResolvedValueOnce(file)

    expect(await downloadSharedFile(BOB.id, FILE_ID)).toBe(file)
    expect(query.mock.calls[0][1]).toEqual([FILE_ID, BOB.id])
    expect(downloadFile).toHaveBeenCalledWith(OWNER, FILE_ID)
  })

  it('returns null when the file is not (or no longer) shared with me', async () => {
    dbAnswers([], [{ owner_id: OWNER, folder_id: null }])
    expect(await downloadSharedFile(BOB.id, FILE_ID)).toBeNull()
    expect(downloadFile).not.toHaveBeenCalled()
  })

  it('returns null when the file does not exist', async () => {
    dbAnswers([], [])
    expect(await downloadSharedFile(BOB.id, FILE_ID)).toBeNull()
  })

  it('downloads a file that is inside a folder shared with me', async () => {
    dbAnswers([], [{ owner_id: OWNER, folder_id: SUB_ID }], [{ owner_id: OWNER }])
    downloadFile.mockResolvedValueOnce(file)

    expect(await downloadSharedFile(BOB.id, FILE_ID)).toBe(file)
    expect(query.mock.calls[2][1]).toEqual([SUB_ID, BOB.id])
    expect(downloadFile).toHaveBeenCalledWith(OWNER, FILE_ID)
  })

  it('refuses a file whose folder is not shared with me', async () => {
    dbAnswers([], [{ owner_id: OWNER, folder_id: SUB_ID }], [])
    expect(await downloadSharedFile(BOB.id, FILE_ID)).toBeNull()
    expect(downloadFile).not.toHaveBeenCalled()
  })

  it('refuses if the folder owner is not the file owner', async () => {
    dbAnswers([], [{ owner_id: 'someone-else', folder_id: SUB_ID }], [{ owner_id: OWNER }])
    expect(await downloadSharedFile(BOB.id, FILE_ID)).toBeNull()
  })

  it('refuses a file that is no longer clean (403)', async () => {
    dbAnswers([{ owner_id: OWNER }])
    downloadFile.mockRejectedValueOnce(new QuarantineError('malicious'))
    await expect(downloadSharedFile(BOB.id, FILE_ID)).rejects.toBeInstanceOf(QuarantineError)
  })
})
