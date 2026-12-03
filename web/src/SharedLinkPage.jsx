// SecureShare - public page opened from a share link: /s/<token>
// No account needed: it only uses the public routes /api/public/links/...
import { useEffect, useState } from 'react'
import { callApi, jsonBody, formatSize, saveDownload } from './api.js'
import './App.css'

/** Public page opened from a share link: /s/<token>. No account needed. */
export default function SharedLinkPage ({ token }) {
  const [info, setInfo] = useState(null)
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    callApi(`/api/public/links/${token}`)
      .then(data => setInfo(data.link))
      .catch(err => setMessage({ type: 'error', text: err.message }))
  }, [token])

  async function handleDownload (event) {
    event.preventDefault()
    setDownloading(true)
    setMessage(null)
    try {
      const res = await callApi(`/api/public/links/${token}/download`, jsonBody('POST', {
        password: password || undefined
      }), { raw: true })
      await saveDownload(res, info.file_name)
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
