// The files of a site that offers one Crypto, `Test Bitcoin`, that answers CRYPTO_RULES_0_2 for BTC_0_1 (`files/crypto.js`), and its declaration.
// `behaviour` is how the Crypto starts (see `window.cryptoDefaults`): a spec that wants an install to refuse it, or the browser to refuse what it answers, names the lie here;
// `window.cryptoBehaviour` changes it later. The declaration asks for no code: the Crypto reads no chain.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const TEST_BTC_CRYPTO = Object.freeze({
  id: 'btc',
  name: 'Test Bitcoin',
  codes: ['BTC_0_1']
})

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function testBtcCryptoFiles () {
  return siteFiles(ROOT)
}

/** The declaration of the Crypto. @param {{ id?: string, name?: string, codes?: string[], page?: readonly object[] }} [options] */
export function testBtcCrypto ({ id = TEST_BTC_CRYPTO.id, name = TEST_BTC_CRYPTO.name, codes = [...TEST_BTC_CRYPTO.codes], page } = {}) {
  return { type: 'crypto', id, name, codes, hosting: 'page', entry: 'index.html', ...(page === undefined ? {} : { page }) }
}

/**
 * The files of a site that offers the Crypto.
 * @param {{ version?: string, appId?: string, pageScript?: string, behaviour?: Record<string, boolean | number> } & Parameters<typeof testBtcCrypto>[0]} [options] `appId` is the package name the manifest declares, `pageScript` the code its pages' doors are answered with (`page` names the doors)
 * @returns {Record<string, string>} path -> content
 */
export function testBtcCryptoSiteFiles ({ version = '1.0.0', appId = 'bitcoin.fixture.example', behaviour = {}, pageScript = '', ...crypto } = {}) {
  const files = { ...testBtcCryptoFiles(), 'behaviour.js': `window.cryptoDefaults = ${JSON.stringify(behaviour)};\n${pageScript}` }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Bitcoin fixture',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [testBtcCrypto(crypto)]
    })
  }
}
