/**
 * Unit tests for src/services/share.service.js (story 1, FR-STO-05 and FR-STO-07).
 * PostgreSQL and the file download are replaced by fakes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  shareFile,
  listMyShares,
  revokeShare,
  listSharedWithMe,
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
  it('creates the table, deleted with its file or its user', async () => {
    dbAnswers([])
    await initFileSharesTable()
    const sql = query.mock.calls[0][0]
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS file_shares')
    expect(sql).toContain('REFERENCES files(id) ON DELETE CASCADE')
    expect(sql).toContain('REFERENCES users(id) ON DELETE CASCADE')
    expect(sql).toContain('UNIQUE (file_id, recipient_id)')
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

describe('listMyShares', () => {
  it('returns the people I shared my files with', async () => {
    dbAnswers([{ id: SHARE_ID, recipient_email: BOB.email }])
    const shares = await listMyShares(OWNER)
    expect(shares).toHaveLength(1)
    expect(query.mock.calls[0][1]).toEqual([OWNER])
  })
})

describe('revokeShare', () => {
  it('revokes one of my shares (FR-STO-07)', async () => {
    dbAnswers([{ id: SHARE_ID }])
    expect(await revokeShare(OWNER, SHARE_ID)).toBe(true)
    expect(query.mock.calls[0][0]).toContain('DELETE FROM file_shares')
    expect(query.mock.calls[0][1]).toEqual([SHARE_ID, OWNER])
  })

  it('returns false when the share does not exist or is not mine', async () => {
    dbAnswers([])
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
    dbAnswers([])
    expect(await downloadSharedFile(BOB.id, FILE_ID)).toBeNull()
    expect(downloadFile).not.toHaveBeenCalled()
  })

  it('refuses a file that is no longer clean (403)', async () => {
    dbAnswers([{ owner_id: OWNER }])
    downloadFile.mockRejectedValueOnce(new QuarantineError('malicious'))
    await expect(downloadSharedFile(BOB.id, FILE_ID)).rejects.toBeInstanceOf(QuarantineError)
  })
})
