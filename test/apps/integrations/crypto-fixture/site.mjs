// The files of a site that offers one Crypto, `Test Nostr`, that answers CRYPTO_RULES_0_1 for NOSTR_0_1 (`files/crypto.js`), and its declaration.
// `behaviour` is how the Crypto starts (see `window.cryptoDefaults`): a spec that wants an install to refuse it, or the browser to refuse
// what it answers, names the lie here; `window.cryptoBehaviour` changes it later.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const TEST_CRYPTO = Object.freeze({ id: 'nostr', name: 'Test Nostr', codes: ['NOSTR_0_1'] })

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function testCryptoFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

/** The declaration of the Crypto. @param {{ id?: string, name?: string, codes?: string[], uses?: Array<{ code: string, why: string }> }} [options] */
export function testCrypto ({ id = TEST_CRYPTO.id, name = TEST_CRYPTO.name, codes = [...TEST_CRYPTO.codes], uses } = {}) {
  return { type: 'crypto', id, name, codes, hosting: 'page', entry: 'index.html', ...(uses === undefined ? {} : { uses }) }
}

/**
 * The files of a site that offers the Crypto.
 * @param {{ version?: string, behaviour?: Record<string, boolean> } & Parameters<typeof testCrypto>[0]} [options]
 * @returns {Record<string, string>} path -> content
 */
export function testCryptoSiteFiles ({ version = '1.0.0', behaviour = {}, ...crypto } = {}) {
  const files = { ...testCryptoFiles(), 'behaviour.js': `window.cryptoDefaults = ${JSON.stringify(behaviour)}\n` }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'nostr.fixture.example',
      name: 'Nostr fixture',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [testCrypto(crypto)]
    })
  }
}
