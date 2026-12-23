import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// test:changed reads src/wallet/ src/packages/coin-lib/

const WALLET = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
const KEYS = join(WALLET, 'keys')

function sources (dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'tests') return []
    const full = join(dir, entry.name)
    return entry.isDirectory() ? sources(full) : entry.name.endsWith('.ts') ? [full] : []
  })
}

function importsOf (file: string): string[] {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g), ...text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '')
}

describe('what the wallet imports', () => {
  it('has no sources to read nothing from', () => {
    expect(sources(KEYS).length).toBeGreaterThanOrEqual(3)
  })

  it('is never a Node module, Electron or a library that signs through the crypto-browserify stack', () => {
    const forbidden = /^(?:node:|electron$|elliptic$|crypto-browserify$|crypto$|secp256k1$|tiny-secp256k1$|bitcoinjs-lib$)/
    for (const file of [...sources(WALLET), ...sources(join(WALLET, '..', '..', 'wallet'))]) {
      for (const specifier of importsOf(file)) expect(specifier, `${relative(WALLET, file)} imports ${specifier}`).not.toMatch(forbidden)
    }
  })

  it('is in the key layer only the pinned noble and scure packages and the grammar', () => {
    const allowed = /^(?:@noble\/(?:curves|hashes|ciphers)(?:\/[\w./-]+)?|@scure\/(?:base|bip32|bip39|btc-signer)(?:\/[\w./-]+)?|\.\/[\w-]+\.js|\.\.\/\.\.\/\.\.\/wallet\/key-list\.js)$/
    for (const file of sources(KEYS)) {
      for (const specifier of importsOf(file)) expect(specifier, `${relative(WALLET, file)} imports ${specifier}`).toMatch(allowed)
    }
  })
})
