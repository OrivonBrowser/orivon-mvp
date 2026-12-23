// The files of a site that offers one Crypto, `Test Ethereum`, that answers CRYPTO_RULES_0_2 for ETH_0_1 (`files/crypto.js`), and its declaration.
// `behaviour` is how the Crypto starts (see `window.cryptoDefaults`): a spec that wants an install to refuse it, or the browser to refuse what it answers, names the lie here;
// `window.cryptoBehaviour` changes it later. The declaration asks for the read-only profile of ETH_NET_0_1, which the Crypto reads the chain through.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const TEST_ETH_CRYPTO = Object.freeze({
  id: 'eth',
  name: 'Test Ethereum',
  codes: ['ETH_0_1'],
  uses: Object.freeze([Object.freeze({ code: 'ETH_NET_0_1_READONLY', why: 'Reads the chain, the next nonce, the gas and the fees of a transaction you are asked to sign.' })])
})

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function testEthCryptoFiles () {
  return siteFiles(ROOT)
}

/** The declaration of the Crypto. @param {{ id?: string, name?: string, codes?: string[], uses?: Array<{ code: string, why: string }>, page?: readonly object[] }} [options] */
export function testEthCrypto ({ id = TEST_ETH_CRYPTO.id, name = TEST_ETH_CRYPTO.name, codes = [...TEST_ETH_CRYPTO.codes], page, uses = [...TEST_ETH_CRYPTO.uses.map((use) => ({ ...use })), ...(page === undefined ? [] : [{ code: 'ETH_NET_0_1', optional: true, why: 'Sends what you signed when a page asks for it.' }])] } = {}) {
  return { type: 'crypto', id, name, codes, hosting: 'page', entry: 'index.html', uses, assets: codes.includes('ETH_0_1') ? [{ code: 'ETH_0_1', asset: 'ETH', title: 'Ether', decimals: 18, coinType: 60 }] : undefined, ...(page === undefined ? {} : { page }) }
}

/**
 * The files of a site that offers the Crypto.
 * @param {{ version?: string, appId?: string, pageScript?: string, behaviour?: Record<string, boolean | number> } & Parameters<typeof testEthCrypto>[0]} [options] `appId` is the package name the manifest declares, `pageScript` the code its pages' doors are answered with (`page` names the doors)
 * @returns {Record<string, string>} path -> content
 */
export function testEthCryptoSiteFiles ({ version = '1.0.0', appId = 'ethereum.fixture.example', behaviour = {}, pageScript = '', ...crypto } = {}) {
  const files = { ...testEthCryptoFiles(), 'behaviour.js': `window.cryptoDefaults = ${JSON.stringify(behaviour)};\n${pageScript}` }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Ethereum fixture',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [testEthCrypto(crypto)]
    })
  }
}
