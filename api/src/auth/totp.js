import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { decrypt, encrypt, getMasterKey } from '../utils/crypto.js'

export function newFactor () {
  const seed = randomBytes(20)
  const bits = Array.from(seed, byte => byte.toString(2).padStart(8, '0')).join('')
  const key = bits.match(/.{5}/g).map(group => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(group, 2)]).join('')
  const { iv, tag, data } = encrypt(seed, getMasterKey())
  return { key, sealed: Buffer.concat([iv, tag, data]) }
}

export function openFactor (sealed) {
  return decrypt({ iv: sealed.subarray(0, 12), tag: sealed.subarray(12, 28), data: sealed.subarray(28) }, getMasterKey())
}

export function matchingStep (seed, code, now = Date.now()) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null
  const current = Math.floor(now / 30000)
  for (const step of [current, current - 1, current + 1]) {
    const counter = Buffer.alloc(8)
    counter.writeBigUInt64BE(BigInt(step))
    const mac = createHmac('sha1', seed).update(counter).digest()
    const offset = mac[mac.length - 1] & 15
    const digits = ((mac.readUInt32BE(offset) & 0x7fffffff) % 1000000).toString().padStart(6, '0')
    if (timingSafeEqual(Buffer.from(code), Buffer.from(digits))) return step
  }
  return null
}

export function recoveryHash (code) {
  return createHash('sha256').update(code).digest('hex')
}
