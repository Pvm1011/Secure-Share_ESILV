import { createHash } from 'node:crypto'

export async function checkPasswordBreach (password) {
  const hash = createHash('sha1').update(password).digest('hex').toUpperCase()
  const response = await fetch('https://api.pwnedpasswords.com/range/' + hash.slice(0, 5), {
    headers: { 'Add-Padding': 'true', 'User-Agent': 'SecureShare-Password-Checker' },
    signal: AbortSignal.timeout(5000)
  })
  if (!response.ok) throw new Error('Password breach service unavailable')
  const lines = (await response.text()).trim().split(/\r?\n/)
  if (!lines.every(line => /^[A-F0-9]{35}:\d+$/.test(line))) throw new Error('Invalid breach response')
  const match = lines.find(line => line.startsWith(hash.slice(5) + ':'))
  const count = match ? Number(match.split(':')[1]) : 0
  return { breached: count > 0, count }
}
