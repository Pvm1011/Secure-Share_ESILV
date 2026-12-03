/**
 * Unit tests for src/services/link.service.js (SCRUM-26, FR-STO-06).
 * PostgreSQL and the file download are replaced by fakes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  createToken,
  hashToken,
  hashPassword,
  checkPassword,
  validateLinkOptions,
  buildLinkUrl,
  linkProblem,
  createLink,
  getLinkInfo,
  downloadWithLink,
  listLinks,
  revokeLink,
  linkStatus,
  initShareLinksTable,
  LinkError,
  DEFAULT_DAYS
} from '../../src/services/link.service.js'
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

const OWNER = 'demo-user'
const FILE_ID = '3f2c1a9e-8b7d-4c6e-9f10-1234567890ab'
const TOKEN = 'a'.repeat(43)
const DAY = 24 * 60 * 60 * 1000

/** The fake database answers these results, one per query, in this order. */
function dbAnswers (...results) {
  for (const rows of results) {
    query.mockResolvedValueOnce({ rows })
  }
}

/** A link row as returned by the database. */
function linkRow (overrides = {}) {
  return {
    id: 'link-1',
    file_id: FILE_ID,
    owner_id: OWNER,
    password_hash: null,
    expires_at: new Date(Date.now() + DAY).toISOString(),
    max_downloads: null,
    download_count: 0,
    revoked_at: null,
    original_name: 'report.pdf',
    mime_type: 'application/pdf',
    size_bytes: 1234,
    scan_status: 'clean',
    ...overrides
  }
}

beforeEach(() => {
  query.mockReset()
  downloadFile.mockReset()
})

afterEach(() => {
  delete process.env.PUBLIC_WEB_URL
})

describe('initShareLinksTable', () => {
  it('creates the table, deleted with its file (FR-STO-04)', async () => {
    dbAnswers([])
    await initShareLinksTable()
    expect(query.mock.calls[0][0]).toContain('CREATE TABLE IF NOT EXISTS share_links')
    expect(query.mock.calls[0][0]).toContain('ON DELETE CASCADE')
  })
})

describe('tokens', () => {
  it('creates a random token that cannot be guessed (256 bits)', () => {
    const token = createToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(createToken()).not.toBe(token)
  })

  it('stores only a fingerprint of the token', () => {
    expect(hashToken(TOKEN)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashToken(TOKEN)).toBe(hashToken(TOKEN))
    expect(hashToken(TOKEN)).not.toContain(TOKEN)
  })
})

describe('passwords', () => {
  it('never stores the password itself', () => {
    const stored = hashPassword('correct horse')
    expect(stored.startsWith('scrypt$')).toBe(true)
    expect(stored).not.toContain('correct horse')
  })

  it('uses a different salt each time', () => {
    expect(hashPassword('same password')).not.toBe(hashPassword('same password'))
  })

  it('accepts the right password and refuses a wrong one', () => {
    const stored = hashPassword('correct horse')
    expect(checkPassword('correct horse', stored)).toBe(true)
    expect(checkPassword('wrong horse!', stored)).toBe(false)
  })

  it('refuses a missing password or a broken stored value', () => {
    const stored = hashPassword('correct horse')
    expect(checkPassword(undefined, stored)).toBe(false)
    expect(checkPassword('correct horse', null)).toBe(false)
    expect(checkPassword('correct horse', 'md5$abc$def')).toBe(false)
    expect(checkPassword('correct horse', 'scrypt$$')).toBe(false)
  })
})

describe('validateLinkOptions', () => {
  it('uses 7 days, no password and no limit by default', () => {
    expect(validateLinkOptions()).toEqual({ days: DEFAULT_DAYS, password: null, maxDownloads: null })
    expect(validateLinkOptions({ password: '', maxDownloads: '' })).toEqual({ days: 7, password: null, maxDownloads: null })
  })

  it('accepts valid options (numbers can come as text)', () => {
    expect(validateLinkOptions({ expiresInDays: '30', password: 'longenough', maxDownloads: '5' }))
      .toEqual({ days: 30, password: 'longenough', maxDownloads: 5 })
  })

  it('refuses more than 30 days, 0 days or a decimal number', () => {
    for (const expiresInDays of [0, 31, 1.5, 'abc']) {
      expect(() => validateLinkOptions({ expiresInDays })).toThrow(LinkError)
    }
  })

  it('refuses a password shorter than 8 characters', () => {
    expect(() => validateLinkOptions({ password: 'short' })).toThrow('at least 8')
    expect(() => validateLinkOptions({ password: 12345678 })).toThrow(LinkError)
  })

  it('refuses a download limit that is not between 1 and 1000', () => {
    for (const maxDownloads of [0, 1001, 2.5, 'x']) {
      expect(() => validateLinkOptions({ maxDownloads })).toThrow(LinkError)
    }
  })

  it('answers with a 400 status', () => {
    try {
      validateLinkOptions({ expiresInDays: 99 })
    } catch (err) {
      expect(err.status).toBe(400)
    }
  })
})

describe('buildLinkUrl', () => {
  it('points to the website page /s/<token>', () => {
    expect(buildLinkUrl(TOKEN)).toBe(`http://localhost:3000/s/${TOKEN}`)
  })

  it('uses PUBLIC_WEB_URL when it is set', () => {
    process.env.PUBLIC_WEB_URL = 'https://share.example.org/'
    expect(buildLinkUrl(TOKEN)).toBe(`https://share.example.org/s/${TOKEN}`)
  })
})

describe('linkProblem', () => {
  it('is null for a valid link', () => {
    expect(linkProblem(linkRow())).toBeNull()
  })

  it('explains a revoked, expired or used-up link', () => {
    expect(linkProblem(linkRow({ revoked_at: new Date() }))).toContain('revoked')
    expect(linkProblem(linkRow({ expires_at: new Date(Date.now() - 1000) }))).toContain('expired')
    expect(linkProblem(linkRow({ max_downloads: 2, download_count: 2 }))).toContain('limit')
  })
})

describe('createLink', () => {
  it('creates a link for a clean file and returns the address once', async () => {
    dbAnswers(
      [{ id: FILE_ID, original_name: 'report.pdf', scan_status: 'clean' }],
      [{ id: 'link-1', file_id: FILE_ID, max_downloads: 3 }]
    )
    const link = await createLink(OWNER, FILE_ID, { expiresInDays: 10, password: 'longenough', maxDownloads: 3 })

    expect(link.url).toBe(`http://localhost:3000/s/${link.token}`)
    expect(link.has_password).toBe(true)
    expect(link.file_name).toBe('report.pdf')

    const params = query.mock.calls[1][1]
    expect(params[2]).toBe(OWNER)
    expect(params[3]).toBe(hashToken(link.token)) // only the fingerprint is stored
    expect(params[4]).not.toContain('longenough') // only the password hash is stored
    expect(checkPassword('longenough', params[4])).toBe(true)
    const days = (params[5].getTime() - Date.now()) / DAY
    expect(days).toBeGreaterThan(9.9)
    expect(days).toBeLessThanOrEqual(10)
    expect(params[6]).toBe(3)
  })

  it('stores no password when there is none', async () => {
    dbAnswers([{ id: FILE_ID, scan_status: 'clean' }], [{ id: 'link-1' }])
    const link = await createLink(OWNER, FILE_ID, {})
    expect(link.has_password).toBe(false)
    expect(query.mock.calls[1][1][4]).toBeNull()
  })

  it('refuses to share a file that is not clean (FR-THR-05)', async () => {
    dbAnswers([{ id: FILE_ID, scan_status: 'pending' }])
    await expect(createLink(OWNER, FILE_ID, {})).rejects.toBeInstanceOf(QuarantineError)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('returns null when the file does not exist or is not mine', async () => {
    dbAnswers([])
    expect(await createLink(OWNER, FILE_ID, {})).toBeNull()
    expect(query.mock.calls[0][1]).toEqual([FILE_ID, OWNER])
  })

  it('checks the options before asking the database', async () => {
    await expect(createLink(OWNER, FILE_ID, { expiresInDays: 60 })).rejects.toMatchObject({ status: 400 })
    expect(query).not.toHaveBeenCalled()
  })
})

describe('getLinkInfo', () => {
  it('describes the file behind a valid link', async () => {
    dbAnswers([linkRow({ max_downloads: 5, download_count: 2, password_hash: 'scrypt$aa$bb' })])
    const info = await getLinkInfo(TOKEN)

    expect(info.file_name).toBe('report.pdf')
    expect(info.needs_password).toBe(true)
    expect(info.downloads_left).toBe(3)
    expect(info.available).toBe(true)
    expect(query.mock.calls[0][1]).toEqual([hashToken(TOKEN)])
  })

  it('has no download limit when there is none', async () => {
    dbAnswers([linkRow()])
    expect((await getLinkInfo(TOKEN)).downloads_left).toBeNull()
  })

  it('returns 404 for an unknown link', async () => {
    dbAnswers([])
    await expect(getLinkInfo(TOKEN)).rejects.toMatchObject({ status: 404 })
  })

  it('returns 404 for a token with a wrong length, without asking the database', async () => {
    await expect(getLinkInfo('short')).rejects.toMatchObject({ status: 404 })
    expect(query).not.toHaveBeenCalled()
  })

  it('returns 410 for an expired link', async () => {
    dbAnswers([linkRow({ expires_at: new Date(Date.now() - 1000) })])
    await expect(getLinkInfo(TOKEN)).rejects.toMatchObject({ status: 410 })
  })
})

describe('downloadWithLink', () => {
  const file = { name: 'report.pdf', mimeType: 'application/pdf', content: Buffer.from('pdf') }

  it('counts the download and returns the decrypted file', async () => {
    dbAnswers([linkRow()], [{ download_count: 1 }])
    downloadFile.mockResolvedValueOnce(file)

    expect(await downloadWithLink(TOKEN)).toBe(file)
    expect(query.mock.calls[1][0]).toContain('download_count = download_count + 1')
    expect(downloadFile).toHaveBeenCalledWith(OWNER, FILE_ID)
  })

  it('accepts the right password', async () => {
    dbAnswers([linkRow({ password_hash: hashPassword('longenough') })], [{ download_count: 1 }])
    downloadFile.mockResolvedValueOnce(file)
    expect(await downloadWithLink(TOKEN, 'longenough')).toBe(file)
  })

  it('refuses a wrong password (401) and does not count it', async () => {
    dbAnswers([linkRow({ password_hash: hashPassword('longenough') })])
    await expect(downloadWithLink(TOKEN, 'wrong-password')).rejects.toMatchObject({ status: 401 })
    expect(query).toHaveBeenCalledTimes(1)
    expect(downloadFile).not.toHaveBeenCalled()
  })

  it('refuses a missing password when one is needed (401)', async () => {
    dbAnswers([linkRow({ password_hash: hashPassword('longenough') })])
    await expect(downloadWithLink(TOKEN)).rejects.toMatchObject({ status: 401 })
  })

  it('returns 404 for an unknown link', async () => {
    dbAnswers([])
    await expect(downloadWithLink(TOKEN)).rejects.toMatchObject({ status: 404 })
  })

  it('returns 410 when the download limit is reached', async () => {
    dbAnswers([linkRow({ max_downloads: 1, download_count: 1 })])
    await expect(downloadWithLink(TOKEN)).rejects.toMatchObject({ status: 410 })
    expect(downloadFile).not.toHaveBeenCalled()
  })

  it('returns 410 for a revoked link', async () => {
    dbAnswers([linkRow({ revoked_at: new Date() })])
    await expect(downloadWithLink(TOKEN)).rejects.toMatchObject({ status: 410 })
  })

  it('returns 410 when the last download was taken at the same moment', async () => {
    dbAnswers([linkRow({ max_downloads: 1 })], [])
    await expect(downloadWithLink(TOKEN)).rejects.toMatchObject({ status: 410 })
    expect(downloadFile).not.toHaveBeenCalled()
  })

  it('refuses a file that is no longer clean (403)', async () => {
    dbAnswers([linkRow({ scan_status: 'malicious' })])
    await expect(downloadWithLink(TOKEN)).rejects.toBeInstanceOf(QuarantineError)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('returns 404 if the file disappeared in the meantime', async () => {
    dbAnswers([linkRow()], [{ download_count: 1 }])
    downloadFile.mockResolvedValueOnce(null)
    await expect(downloadWithLink(TOKEN)).rejects.toMatchObject({ status: 404 })
  })
})

describe('linkStatus (SCRUM-28)', () => {
  it('says if a link is active, revoked, expired or used up', () => {
    expect(linkStatus(linkRow())).toBe('active')
    expect(linkStatus(linkRow({ revoked_at: new Date() }))).toBe('revoked')
    expect(linkStatus(linkRow({ expires_at: new Date(Date.now() - 1000) }))).toBe('expired')
    expect(linkStatus(linkRow({ max_downloads: 1, download_count: 1 }))).toBe('used up')
  })

  it('says revoked first when several things are true', () => {
    expect(linkStatus(linkRow({ revoked_at: new Date(), expires_at: new Date(0) }))).toBe('revoked')
  })
})

describe('listLinks (SCRUM-28)', () => {
  const rows = [
    linkRow({ id: 'active-1' }),
    linkRow({ id: 'revoked-1', revoked_at: new Date() }),
    linkRow({ id: 'expired-1', expires_at: new Date(Date.now() - 1000) })
  ]

  it('returns only my active links by default', async () => {
    dbAnswers(rows)
    const links = await listLinks(OWNER)

    expect(links.map(l => l.id)).toEqual(['active-1'])
    expect(links[0].status).toBe('active')
    expect(query.mock.calls[0][1]).toEqual([OWNER])
  })

  it('returns all my links with their status when asked', async () => {
    dbAnswers(rows)
    const links = await listLinks(OWNER, { all: true })
    expect(links.map(l => l.status)).toEqual(['active', 'revoked', 'expired'])
  })

  it('never returns the address or the fingerprint of a link', async () => {
    dbAnswers(rows)
    await listLinks(OWNER)
    const sql = query.mock.calls[0][0]
    expect(sql).not.toContain('token_hash')
    expect(sql).not.toContain('password_hash,')
  })
})

describe('revokeLink (SCRUM-27)', () => {
  const LINK_ID = 'b2c3d4e5-0000-4000-8000-0000000000aa'

  it('revokes one of my links', async () => {
    dbAnswers([{ id: LINK_ID }])
    expect(await revokeLink(OWNER, LINK_ID)).toBe(true)
    expect(query.mock.calls[0][0]).toContain('revoked_at = COALESCE(revoked_at, now())')
    expect(query.mock.calls[0][1]).toEqual([LINK_ID, OWNER])
  })

  it('returns false when the link does not exist or is not mine', async () => {
    dbAnswers([])
    expect(await revokeLink(OWNER, LINK_ID)).toBe(false)
  })

  it('makes the link unusable right away (FR-STO-07)', async () => {
    dbAnswers([linkRow({ revoked_at: new Date() })])
    await expect(downloadWithLink(TOKEN)).rejects.toMatchObject({ status: 410 })
  })
})
