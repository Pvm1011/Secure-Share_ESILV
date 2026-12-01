// SecureShare - Security page (axis 3), only for admins
// Shows the files in quarantine, the scan queue and the scan history.
import { useEffect, useState } from 'react'
import { callApi, formatSize } from './api.js'
import './Security.css'

const REFRESH_MS = 5000

const STATUS_LABELS = {
  pending: 'Scan in progress',
  clean: 'Clean',
  malicious: 'Malicious',
  suspicious: 'Suspicious',
  error: 'Scan failed'
}

const SOURCE_LABELS = {
  'file-type': 'Real type check',
  'virustotal-hash': 'VirusTotal (hash)',
  'virustotal-upload': 'VirusTotal (upload)',
  scanner: 'Scanner'
}

function label (labels, value) {
  if (labels[value]) {
    return labels[value]
  }

  return value
}

function formatDate (value) {
  return new Date(value).toLocaleString()
}

function lastReason (scans, fileId) {
  const scan = scans.find((s) => s.file_id === fileId)

  if (!scan || !scan.reason) {
    return '-'
  }

  return scan.reason
}

export default function SecurityPage ({ session, onBack, onLogout }) {
  const api = (path, options) => callApi(path, options, { token: session.token, onUnauthorized: onLogout })

  const [quarantine, setQuarantine] = useState([])
  const [scans, setScans] = useState([])
  const [waiting, setWaiting] = useState(0)
  const [message, setMessage] = useState(null)

  async function load () {
    try {
      const [quarantineData, scanData] = await Promise.all([
        api('/api/quarantine'),
        api('/api/scans')
      ])

      setQuarantine(quarantineData.files)
      setScans(scanData.scans)
      setWaiting(scanData.waiting)
    } catch (err) {
      setMessage({ type: 'error', text: err.message })
    }
  }

  async function rescan (file) {
    try {
      await api('/api/scans/' + file.id, { method: 'POST' })
      setMessage({ type: 'success', text: file.original_name + ' will be scanned again.' })
      load()
    } catch (err) {
      setMessage({ type: 'error', text: err.message })
    }
  }

  useEffect(() => {
    load()
    const timer = setInterval(load, REFRESH_MS)

    return () => {
      clearInterval(timer)
    }
  }, [])

  return (
    <main className="security-page">
      <header className="security-header">
        <div>
          <h1>Security</h1>
          <p>Files blocked by the virus scan. Refreshed every 5 seconds.</p>
        </div>
        <button className="security-button" onClick={onBack}>Back to my files</button>
      </header>

      {message && (
        <div className={'security-message ' + message.type}>{message.text}</div>
      )}

      <section className="security-stats">
        <div className="security-stat">
          <strong>{quarantine.length}</strong>
          <span>files in quarantine</span>
        </div>
        <div className="security-stat">
          <strong>{waiting}</strong>
          <span>files waiting for a scan</span>
        </div>
        <div className="security-stat">
          <strong>{scans.length}</strong>
          <span>scans done</span>
        </div>
      </section>

      <section className="security-card">
        <h2>Quarantine</h2>

        {quarantine.length === 0 && (
          <p className="security-empty">No file in quarantine.</p>
        )}

        {quarantine.length > 0 && (
          <table className="security-table">
            <thead>
              <tr>
                <th>File</th>
                <th>Status</th>
                <th>Reason</th>
                <th>Size</th>
                <th>Uploaded</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {quarantine.map((file) => (
                <tr key={file.id}>
                  <td>{file.original_name}</td>
                  <td>
                    <span className={'security-badge ' + file.scan_status}>
                      {label(STATUS_LABELS, file.scan_status)}
                    </span>
                  </td>
                  <td>{lastReason(scans, file.id)}</td>
                  <td>{formatSize(file.size_bytes)}</td>
                  <td>{formatDate(file.created_at)}</td>
                  <td>
                    <button className="security-button" onClick={() => rescan(file)}>Rescan</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="security-card">
        <h2>Last scans</h2>

        {scans.length === 0 && (
          <p className="security-empty">No scan yet.</p>
        )}

        {scans.length > 0 && (
          <table className="security-table">
            <thead>
              <tr>
                <th>File</th>
                <th>Result</th>
                <th>Checked by</th>
                <th>Reason</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {scans.slice(0, 20).map((scan) => (
                <tr key={scan.id}>
                  <td>{scan.original_name}</td>
                  <td>
                    <span className={'security-badge ' + scan.status}>
                      {label(STATUS_LABELS, scan.status)}
                    </span>
                  </td>
                  <td>{label(SOURCE_LABELS, scan.source)}</td>
                  <td>{scan.reason || '-'}</td>
                  <td>{formatDate(scan.scanned_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  )
}
