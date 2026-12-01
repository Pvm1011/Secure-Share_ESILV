// SecureShare - My files page (folders, upload, download, rename, move, delete, share links, my links)
// and the public page /s/<token> opened by the people who receive a share link
import { useEffect, useState } from 'react'
import './App.css'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000'
const MAX_SIZE = 32 * 1024 * 1024
const MAX_FILES = 10

const STATUS_LABELS = {
  pending: 'Scan in progress',
  clean: 'Clean',
  infected: 'Quarantined',
  malicious: 'Quarantined',
  suspicious: 'Quarantined'
}

function formatSize (bytes) {
  const n = Number(bytes)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

async function readError (res) {
  try {
    const data = await res.json()
    return data.message || `Error ${res.status}`
  } catch {
    return `Error ${res.status}`
  }
}

async function api (path, options = {}) {
  const res = await fetch(`${API_URL}${path}`, options)
  if (!res.ok) {
    const error = new Error(await readError(res))
    error.status = res.status
    throw error
  }
  return res.status === 204 ? null : res.json()
}

function jsonBody (method, data) {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }
}

/** Returns the path from the root to a folder: [root child, ..., folder]. */
function pathTo (folderId, allFolders) {
  const path = []
  let current = allFolders.find(f => f.id === folderId)
  while (current) {
    path.unshift(current)
    const parentId = current.parent_id
    current = allFolders.find(f => f.id === parentId)
  }
  return path
}

function FilesPage () {
  const [currentFolder, setCurrentFolder] = useState(null) // null = root
  const [allFolders, setAllFolders] = useState([])
  const [files, setFiles] = useState([])
  const [selected, setSelected] = useState([])
  const [message, setMessage] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [links, setLinks] = useState([])
  const [showAllLinks, setShowAllLinks] = useState(false)

  const subfolders = allFolders.filter(f => (f.parent_id ?? null) === currentFolder)
  const breadcrumb = pathTo(currentFolder, allFolders)

  function showError (err) {
    setMessage({ type: 'error', text: err.message })
  }

  async function load (folderId = currentFolder) {
    try {
      const filter = folderId ?? 'root'
      const [folderData, fileData, linkData] = await Promise.all([
        api('/api/folders'),
        api(`/api/files?folderId=${filter}`),
        api(`/api/links${showAllLinks ? '?all=true' : ''}`)
      ])
      setAllFolders(folderData.folders || [])
      setFiles(fileData.files || [])
      setLinks(linkData.links || [])
    } catch (err) {
      if (err.status === undefined) {
        setMessage({ type: 'error', text: 'Cannot reach the API (is docker compose up running?)' })
      } else {
        showError(err)
      }
    }
  }

  useEffect(() => {
    load(currentFolder)
  }, [currentFolder, showAllLinks])

  function openFolder (folderId) {
    setMessage(null)
    setCurrentFolder(folderId)
  }

  // ---------- Folders

  async function handleCreateFolder () {
    const name = window.prompt('Folder name:')
    if (!name) return
    try {
      await api('/api/folders', jsonBody('POST', { name, parentId: currentFolder }))
      setMessage({ type: 'success', text: `Folder "${name}" created.` })
      await load()
    } catch (err) {
      showError(err)
    }
  }

  async function handleRenameFolder (folder) {
    const name = window.prompt('New folder name:', folder.name)
    if (!name || name === folder.name) return
    try {
      await api(`/api/folders/${folder.id}`, jsonBody('PUT', { name }))
      setMessage({ type: 'success', text: `Folder renamed to "${name}".` })
      await load()
    } catch (err) {
      showError(err)
    }
  }

  async function handleMoveFolder (folder, parentId) {
    try {
      await api(`/api/folders/${folder.id}`, jsonBody('PUT', { parentId: parentId || null }))
      setMessage({ type: 'success', text: `Folder "${folder.name}" moved.` })
      await load()
    } catch (err) {
      showError(err)
    }
  }

  async function handleDeleteFolder (folder) {
    if (!window.confirm(`Delete the folder "${folder.name}"?`)) return
    try {
      await api(`/api/folders/${folder.id}`, { method: 'DELETE' })
    } catch (err) {
      if (err.status !== 409) return showError(err)
      const sure = window.confirm(
        `"${folder.name}" is not empty. Delete it with all its subfolders and files? This cannot be undone.`
      )
      if (!sure) return
      try {
        await api(`/api/folders/${folder.id}?force=true`, { method: 'DELETE' })
      } catch (forceErr) {
        return showError(forceErr)
      }
    }
    setMessage({ type: 'success', text: `Folder "${folder.name}" deleted.` })
    await load()
  }

  // ---------- Files

  function handleSelect (event) {
    setSelected(Array.from(event.target.files))
    setMessage(null)
  }

  async function handleUpload (event) {
    event.preventDefault()

    if (selected.length === 0) {
      setMessage({ type: 'error', text: 'Choose at least one file.' })
      return
    }
    if (selected.length > MAX_FILES) {
      setMessage({ type: 'error', text: `Maximum ${MAX_FILES} files at once.` })
      return
    }
    const tooBig = selected.find(f => f.size > MAX_SIZE)
    if (tooBig) {
      setMessage({ type: 'error', text: `"${tooBig.name}" is larger than 32 MB.` })
      return
    }

    const form = new FormData()
    if (currentFolder) form.append('folderId', currentFolder)
    selected.forEach(f => form.append('files', f))

    setUploading(true)
    try {
      const data = await api('/api/files', { method: 'POST', body: form })
      setMessage({ type: 'success', text: `${data.files.length} file(s) uploaded.` })
      setSelected([])
      event.target.reset()
      await load()
    } catch (err) {
      showError(err)
    } finally {
      setUploading(false)
    }
  }

  async function handleDownload (file) {
    try {
      const res = await fetch(`${API_URL}/api/files/${file.id}/download`)
      if (!res.ok) throw new Error(await readError(res))
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = file.original_name
      link.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      showError(err)
    }
  }

  async function handleRename (file) {
    const name = window.prompt('New name:', file.original_name)
    if (!name || name === file.original_name) return
    try {
      await api(`/api/files/${file.id}`, jsonBody('PUT', { name }))
      setMessage({ type: 'success', text: `Renamed to "${name}".` })
      await load()
    } catch (err) {
      showError(err)
    }
  }

  async function handleMoveFile (file, folderId) {
    try {
      await api(`/api/files/${file.id}`, jsonBody('PUT', { folderId: folderId || null }))
      setMessage({ type: 'success', text: `"${file.original_name}" moved.` })
      await load()
    } catch (err) {
      showError(err)
    }
  }

  async function handleShareLink (file) {
    const days = window.prompt('The link expires after how many days? (1 to 30)', '7')
    if (days === null) return
    const password = window.prompt('Password for the link (at least 8 characters, leave empty for none):', '')
    if (password === null) return
    const maxDownloads = window.prompt('Maximum number of downloads (leave empty for no limit):', '')
    if (maxDownloads === null) return

    try {
      const data = await api(`/api/files/${file.id}/links`, jsonBody('POST', {
        expiresInDays: Number(days),
        password: password || undefined,
        maxDownloads: maxDownloads ? Number(maxDownloads) : undefined
      }))
      window.prompt('Copy this link now, it will not be shown again:', data.link.url)
      setMessage({ type: 'success', text: `Share link created for "${file.original_name}".` })
      await load()
    } catch (err) {
      showError(err)
    }
  }

  async function handleRevokeLink (link) {
    if (!window.confirm(`Revoke the link to "${link.file_name}"? Nobody will be able to use it anymore.`)) return
    try {
      await api(`/api/links/${link.id}`, { method: 'DELETE' })
      setMessage({ type: 'success', text: `Link to "${link.file_name}" revoked.` })
      await load()
    } catch (err) {
      showError(err)
    }
  }

  async function handleDelete (file) {
    if (!window.confirm(`Delete "${file.original_name}"? This cannot be undone.`)) return
    try {
      await api(`/api/files/${file.id}`, { method: 'DELETE' })
      setMessage({ type: 'success', text: `"${file.original_name}" deleted.` })
      await load()
    } catch (err) {
      showError(err)
    }
  }

  /** Drop-down list to choose a destination folder. */
  function MoveSelect ({ excludeId, onMove }) {
    return (
      <select
        value=''
        onChange={e => onMove(e.target.value === 'root' ? null : e.target.value)}
        aria-label='Move to'
      >
        <option value='' disabled>Move to…</option>
        <option value='root'>/ (root)</option>
        {allFolders
          .filter(f => f.id !== excludeId)
          .map(f => (
            <option key={f.id} value={f.id}>
              {pathTo(f.id, allFolders).map(p => p.name).join(' / ')}
            </option>
          ))}
      </select>
    )
  }

  return (
    <main className='page'>
      <h1>SecureShare</h1>

      <nav className='breadcrumb'>
        <button type='button' className='link' onClick={() => openFolder(null)}>My files</button>
        {breadcrumb.map(folder => (
          <span key={folder.id}>
            {' / '}
            <button type='button' className='link' onClick={() => openFolder(folder.id)}>{folder.name}</button>
          </span>
        ))}
      </nav>

      <form className='upload' onSubmit={handleUpload}>
        <input type='file' multiple onChange={handleSelect} />
        <button type='submit' disabled={uploading}>
          {uploading ? 'Uploading...' : 'Upload here'}
        </button>
        <button type='button' onClick={handleCreateFolder}>New folder</button>
        <p className='hint'>Up to {MAX_FILES} files, 32 MB max each.</p>
      </form>

      {message && <p className={`message ${message.type}`}>{message.text}</p>}

      {subfolders.length === 0 && files.length === 0
        ? <p className='empty'>This folder is empty.</p>
        : (
          <table className='files'>
            <thead>
              <tr><th>Name</th><th>Size</th><th>Status</th><th>Date</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {subfolders.map(folder => (
                <tr key={folder.id} className='folder-row'>
                  <td>
                    <button type='button' className='link' onClick={() => openFolder(folder.id)}>
                      📁 {folder.name}
                    </button>
                  </td>
                  <td>—</td>
                  <td>—</td>
                  <td>{new Date(folder.created_at).toLocaleString()}</td>
                  <td className='actions'>
                    <button type='button' onClick={() => handleRenameFolder(folder)}>Rename</button>
                    <MoveSelect excludeId={folder.id} onMove={parentId => handleMoveFolder(folder, parentId)} />
                    <button type='button' className='danger' onClick={() => handleDeleteFolder(folder)}>Delete</button>
                  </td>
                </tr>
              ))}
              {files.map(f => (
                <tr key={f.id}>
                  <td>📄 {f.original_name}</td>
                  <td>{formatSize(f.size_bytes)}</td>
                  <td><span className={`status ${f.scan_status}`}>{STATUS_LABELS[f.scan_status] || f.scan_status}</span></td>
                  <td>{new Date(f.created_at).toLocaleString()}</td>
                  <td className='actions'>
                    <button type='button' onClick={() => handleDownload(f)}>Download</button>
                    <button type='button' onClick={() => handleRename(f)}>Rename</button>
                    <button
                      type='button'
                      onClick={() => handleShareLink(f)}
                      disabled={f.scan_status !== 'clean'}
                      title={f.scan_status === 'clean' ? 'Create a share link' : 'Only clean files can be shared'}
                    >
                      Share link
                    </button>
                    <MoveSelect onMove={folderId => handleMoveFile(f, folderId)} />
                    <button type='button' className='danger' onClick={() => handleDelete(f)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          )}

      <section className='links'>
        <h2>My share links</h2>
        <label className='hint'>
          <input
            type='checkbox'
            checked={showAllLinks}
            onChange={e => setShowAllLinks(e.target.checked)}
          />
          {' '}Also show revoked, expired and used-up links
        </label>

        {links.length === 0
          ? <p className='empty'>{showAllLinks ? 'No share links yet.' : 'No active share links.'}</p>
          : (
            <table className='files'>
              <thead>
                <tr><th>File</th><th>Expires</th><th>Downloads</th><th>Password</th><th>Status</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {links.map(link => (
                  <tr key={link.id}>
                    <td>📄 {link.file_name}</td>
                    <td>{new Date(link.expires_at).toLocaleString()}</td>
                    <td>{link.download_count}{link.max_downloads !== null ? ` / ${link.max_downloads}` : ''}</td>
                    <td>{link.has_password ? 'Yes' : 'No'}</td>
                    <td><span className={`status link-${link.status.replace(' ', '-')}`}>{link.status}</span></td>
                    <td className='actions'>
                      {link.status === 'active' && (
                        <button type='button' className='danger' onClick={() => handleRevokeLink(link)}>Revoke</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
      </section>
    </main>
  )
}

/** Public page opened from a share link: /s/<token>. No account needed. */
function SharedLinkPage ({ token }) {
  const [info, setInfo] = useState(null)
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    api(`/api/public/links/${token}`)
      .then(data => setInfo(data.link))
      .catch(err => setMessage({ type: 'error', text: err.message }))
  }, [token])

  async function handleDownload (event) {
    event.preventDefault()
    setDownloading(true)
    setMessage(null)
    try {
      const res = await fetch(`${API_URL}/api/public/links/${token}/download`, jsonBody('POST', {
        password: password || undefined
      }))
      if (!res.ok) throw new Error(await readError(res))
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = info.file_name
      link.click()
      URL.revokeObjectURL(url)
      setMessage({ type: 'success', text: 'Download started.' })
    } catch (err) {
      setMessage({ type: 'error', text: err.message })
    } finally {
      setDownloading(false)
    }
  }

  return (
    <main className='page'>
      <h1>SecureShare</h1>
      <h2>A file was shared with you</h2>

      {info && (
        <form className='upload' onSubmit={handleDownload}>
          <p className='shared-file'>
            📄 <strong>{info.file_name}</strong> ({formatSize(info.size_bytes)})
          </p>
          <p className='hint'>
            Available until {new Date(info.expires_at).toLocaleString()}
            {info.downloads_left !== null && ` · ${info.downloads_left} download(s) left`}
          </p>
          {info.needs_password && (
            <input
              type='password'
              placeholder='Password'
              value={password}
              onChange={e => setPassword(e.target.value)}
              aria-label='Password'
            />
          )}
          <button type='submit' disabled={downloading || !info.available}>
            {downloading ? 'Downloading...' : 'Download'}
          </button>
          {!info.available && <p className='hint'>This file is being checked for viruses. Try again in a few minutes.</p>}
        </form>
      )}

      {message && <p className={`message ${message.type}`}>{message.text}</p>}
    </main>
  )
}

export default function App () {
  const match = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]+)$/)
  if (match) return <SharedLinkPage token={match[1]} />
  return <FilesPage />
}
