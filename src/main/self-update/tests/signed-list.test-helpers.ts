// A signing key of the test's own and a signed list over it, for the suites that read releases.
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import type { PackageFile } from '../auto-update-types.js'

export interface TestKey {
  readonly publicPem: string
  readonly sign: (bytes: Uint8Array) => string
}

export function testKey (): TestKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    sign: (bytes) => sign(null, bytes, privateKey).toString('base64')
  }
}

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

export const packageOf = (name: string, bytes: Uint8Array): PackageFile => ({ name, size: bytes.length, sha256: sha256(bytes) })

export const listBytes = (version: string, files: readonly PackageFile[], extra: Record<string, unknown> = {}): Buffer =>
  Buffer.from(`${JSON.stringify({ format: 'orivon-update/1', version, files, ...extra })}\n`)
