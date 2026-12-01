// Shared helpers used by the pages of the website
export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000'

export function formatSize (bytes) {
  const n = Number(bytes)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export async function readError (res) {
  try {
    const data = await res.json()
    return data.message || `Error ${res.status}`
  } catch {
    return `Error ${res.status}`
  }
}

export function jsonBody (method, data) {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }
}

/**
 * Calls the API. With a token, sends it as "Authorization: Bearer <token>" (axis 1).
 * If the API answers 401 (token expired or invalid), onUnauthorized is called (log out).
 * Returns the raw response when raw is true (for downloads), otherwise the JSON body.
 */
export async function callApi (path, options = {}, { token, onUnauthorized, raw = false } = {}) {
  const headers = new Headers(options.headers)
  if (token) headers.set('Authorization', 'Bearer ' + token)

  const res = await fetch(`${API_URL}${path}`, { ...options, headers })
  if (res.status === 401 && onUnauthorized) onUnauthorized()
  if (!res.ok) {
    const error = new Error(await readError(res))
    error.status = res.status
    throw error
  }
  if (raw) return res
  return res.status === 204 ? null : res.json()
}

/** Saves a downloaded file on the computer of the user. */
export async function saveDownload (res, fileName) {
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}
