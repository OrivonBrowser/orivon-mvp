// The files of a site that offers one Crypto, `Test Nostr`, that answers CRYPTO_RULES_0_2 for NOSTR_0_1 (`files/crypto.js`), and its declaration.
// `behaviour` is how the Crypto starts (see `window.cryptoDefaults`): a spec that wants an install to refuse it, or the browser to refuse
// what it answers, names the lie here; `window.cryptoBehaviour` changes it later.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const TEST_CRYPTO = Object.freeze({ id: 'nostr', name: 'Test Nostr', codes: ['NOSTR_0_1'] })

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function testCryptoFiles () {
  return siteFiles(ROOT)
}

/** The door `TestProviders.CoinProvider` of `files/crypto.js`: the one name of its own a page finds this Crypto under, whose requests walk into what the browser holds a Crypto's `page` to. */
export const TEST_DOOR = Object.freeze({
  name: 'TestProviders.CoinProvider',
  title: TEST_CRYPTO.name,
  methods: ['request'],
  failure: 'throws',
  asks: ['connect', 'sign'],
  declined: { code: 'denied', message: 'The request was declined.' },
  absent: { code: 'unavailable', message: 'Test coin cannot answer now.' }
})

/** The declaration of the Crypto. @param {{ id?: string, name?: string, codes?: string[], uses?: Array<{ code: string, why: string }>, page?: readonly object[] }} [options] */
export function testCrypto ({ id = TEST_CRYPTO.id, name = TEST_CRYPTO.name, codes = [...TEST_CRYPTO.codes], uses, page } = {}) {
  return { type: 'crypto', id, name, codes, hosting: 'page', entry: 'index.html', ...(uses === undefined ? {} : { uses }), ...(page === undefined ? {} : { page }) }
}

/**
 * The files of a site that offers the Crypto.
 * @param {{ version?: string, pageScript?: string, behaviour?: Record<string, boolean | number> } & Parameters<typeof testCrypto>[0]} [options]
 * @returns {Record<string, string>} path -> content
 */
export function testCryptoSiteFiles ({ version = '1.0.0', behaviour = {}, pageScript = '', ...crypto } = {}) {
  const files = { ...testCryptoFiles(), 'behaviour.js': `window.cryptoDefaults = ${JSON.stringify(behaviour)};\n${pageScript}` }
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
