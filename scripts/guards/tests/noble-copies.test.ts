import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)))
const PINS: Record<string, string> = {
  '@noble/curves': '1.9.1',
  '@noble/hashes': '1.8.0',
  '@noble/ciphers': '1.3.0',
  '@scure/base': '1.2.6',
  '@scure/bip32': '1.7.0',
  '@scure/bip39': '1.6.0',
  '@scure/btc-signer': '1.8.1'
}

/** Where `dependency` resolves for code inside `importer` ('' is the repository's own code), and the version found there. */
function resolved (importer: string, dependency: string): { file: string, version: string } {
  const from = importer === '' ? join(ROOT, 'package.json') : join(ROOT, 'node_modules', importer, 'package.json')
  // The packages' exports maps refuse '<pkg>/package.json', so the entry file is resolved and the manifest found above it.
  const file = createRequire(from).resolve(dependency)
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, 'package.json')
    if (!existsSync(manifest)) continue
    const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string, version?: string }
    if (parsed.name === dependency && parsed.version !== undefined) return { file, version: parsed.version }
  }
  throw new Error(`no manifest of ${dependency} above ${file}`)
}

const WALLET_IMPORTERS = ['', 'viem', 'ox', '@scure/bip32', '@scure/btc-signer']
const HASH_IMPORTERS = [...WALLET_IMPORTERS, '@scure/bip39', '@noble/curves']

describe('one curve copy under the wallet', () => {
  it('serves @noble/curves 1.9.1 from one path to the repository, viem, ox, @scure/bip32 and @scure/btc-signer', () => {
    const found = WALLET_IMPORTERS.map((importer) => resolved(importer, '@noble/curves'))
    expect(found.map((entry) => entry.version)).toEqual(WALLET_IMPORTERS.map(() => '1.9.1'))
    expect(new Set(found.map((entry) => entry.file)).size).toBe(1)
  })

  it('serves @noble/hashes 1.8.0 to those and to @scure/bip39 and @noble/curves itself', () => {
    expect(HASH_IMPORTERS.map((importer) => resolved(importer, '@noble/hashes').version)).toEqual(HASH_IMPORTERS.map(() => '1.8.0'))
  })

  it('leaves the 2.x majors to the packages that nest them', () => {
    expect(resolved('@libp2p/crypto', '@noble/curves').version).toMatch(/^2\./)
    expect(resolved('@libp2p/crypto', '@noble/hashes').version).toMatch(/^2\./)
    expect(resolved('@libp2p/crypto', '@noble/curves').file).toContain(join('@libp2p', 'crypto', 'node_modules'))
  })
})

describe('the direct dependencies (devDependencies: every library is bundled)', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { devDependencies: Record<string, string> }

  for (const [name, version] of Object.entries(PINS)) {
    it(`pin ${name} to ${version}, exactly`, () => {
      expect(manifest.devDependencies[name]).toBe(version)
      expect(resolved('', name).version).toBe(version)
    })
  }
})
