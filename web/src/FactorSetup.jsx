import { useState } from 'react'
import { callApi, jsonBody } from './api.js'

export default function FactorSetup ({ session, onEnabled }) {
  const [stage, setStage] = useState(session.twoFactorEnabled ? 'enabled' : 'off')
  const [value, setValue] = useState('')
  const [key, setKey] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const setup = stage === 'password'

  async function submit (event) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const data = await callApi(
        '/api/auth/2fa/' + (setup ? 'setup' : 'confirm'),
        jsonBody('POST', setup ? { password: value } : { code: value }),
        { token: session.token }
      )
      if (!setup) onEnabled()
      setValue('')
      setKey(setup ? data.key : data.recoveryCode)
      setStage(setup ? 'code' : 'recovery')
    } catch (error) {
      setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }

  if (stage === 'off') return <button onClick={() => setStage('password')}>Enable two-factor authentication</button>
  if (stage === 'enabled') return <p>Two-factor authentication enabled.</p>
  if (stage === 'recovery') return <section><h3>Save your recovery code</h3><p>Keep this single-use code in your password manager. Using it with your password resets your authenticator.</p><code>{key}</code> <button onClick={() => { setKey(''); setStage('enabled') }}>I saved it</button></section>
  return (
    <form onSubmit={submit}>
      <h3>Set up two-factor authentication</h3>
      {!setup && <p>In your phone’s authenticator, add a time-based account named SecureShare using this setup key: <code>{key}</code></p>}
      <label>{setup ? 'Confirm your password' : 'Six-digit authenticator code'} <input type={setup ? 'password' : 'text'} autoComplete={setup ? 'current-password' : 'one-time-code'} value={value} onChange={e => setValue(e.target.value)} required /></label>
      <button disabled={busy}>{setup ? 'Get setup key' : 'Verify and enable'}</button>
      {message && <p role="alert">{message}</p>}
    </form>
  )
}
