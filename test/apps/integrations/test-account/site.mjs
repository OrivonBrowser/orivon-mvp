// The files of a site that offers one Account that keeps its keys in its own page (`files/account.js`), and the declaration as a map.
// `keyHeld` is where the declaration says the keys live: 'here' for keys the page holds, and 'elsewhere' for keys another service holds,
// which the declaration must then name a transport for.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** The scheme, the paths and the one payload type the Account answers for, and (when the site asks for it) the Ethereum key it hands out and the Bitcoin scheme and paths it answers for beside them. */
export const TEST_ACCOUNT = Object.freeze({ id: 'keys', name: 'Fixture Keys', scheme: 'secp256k1-schnorr', keyList: ['m/44\'/1237\'/{*}'], ethereum: Object.freeze({ scheme: 'secp256k1-ecdsa', keyList: ['m/44\'/60\'/0\'/0/{*}'] }), bitcoinScheme: 'secp256k1-ecdsa', bitcoinKeyList: ['m/84\'/{*}'], siteCoinKeyList: ['m/44\'/9999\'/{*}'] })

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function testAccountFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

/**
 * The declaration of the Account. `ethereum` adds a descriptor for the Ethereum key it hands out, which lists `sign-many` when `signMany` is set; `bitcoin` adds one for the ECDSA keys under `m/84'/`, which the host serves only once a spec
 * gives it the public keys; `siteCoin` adds one for the keys of a site's own coin under `m/44'/9999'/`, which the host derives and signs a digest with. @param {{ keyHeld?: string, transport?: string, uses?: Array<{ code: string, why: string }>, panel?: string | null, id?: string, ethereum?: boolean, bitcoin?: boolean, signMany?: boolean, siteCoin?: boolean }} [options]
 */
export function testAccount ({ keyHeld = 'here', transport, uses, panel = 'panel.html', id = TEST_ACCOUNT.id, ethereum = false, bitcoin = false, signMany = false, siteCoin = false } = {}) {
  const held = { held: keyHeld, ...(transport === undefined ? {} : { transport }) }
  return {
    type: 'account',
    id,
    name: TEST_ACCOUNT.name,
    hosting: 'page',
    entry: 'index.html',
    ...(panel === null ? {} : { panel }),
    descriptors: [{
      algorithm: { mode: 'hd-wallet', scheme: TEST_ACCOUNT.scheme, capabilities: ['sign', 'nip44-v2'] },
      key: { keyList: TEST_ACCOUNT.keyList, ...held },
      context: { maxPayloadSize: 4096 }
    }, ...ethereum
      ? [{
          algorithm: { mode: 'hd-wallet', scheme: TEST_ACCOUNT.ethereum.scheme, capabilities: signMany ? ['sign', 'sign-many'] : ['sign'] },
          key: { keyList: TEST_ACCOUNT.ethereum.keyList, ...held },
          context: { maxPayloadSize: 4096 }
        }]
      : [], ...bitcoin
      ? [{
          algorithm: { mode: 'hd-wallet', scheme: TEST_ACCOUNT.bitcoinScheme, capabilities: ['sign'] },
          key: { keyList: TEST_ACCOUNT.bitcoinKeyList, ...held },
          context: { maxPayloadSize: 65_536 }
        }]
      : [], ...siteCoin
      ? [{
          algorithm: { mode: 'hd-wallet', scheme: TEST_ACCOUNT.bitcoinScheme, capabilities: ['sign'] },
          key: { keyList: TEST_ACCOUNT.siteCoinKeyList, ...held },
          context: { maxPayloadSize: 4096 }
        }]
      : []],
    ...(uses === undefined ? {} : { uses })
  }
}

/** The network node that sits beside the Account in a site that offers both: it probes for what the Account's host wrote. */
export function testNode ({ id = 'node' } = {}) {
  return { type: 'network-node', id, name: 'Fixture node', codes: ['BTC_NET_0_1_READONLY'], entry: 'node.html' }
}

/**
 * The files of a site that offers the Account (and `others`, other declarations beside it).
 * @param {{ appId?: string, version?: string, others?: object[], firstListHeld?: boolean, firstListFails?: boolean } & Parameters<typeof testAccount>[0]} [options]
 * `appId` is the package name the manifest declares; two copies of the site added to one browser differ in it, as the first to add a package name holds it.
 * `firstListHeld` makes the host answer its first request for the list of its accounts only when a spec calls `window.accountReleaseList()`: the browser asks at once after the install, so a spec cannot set it after.
 * `firstListFails` makes that first request end in an error when it is let go (with `firstListHeld`) or at once (without it); the next request answers.
 * @returns {Record<string, string>} path -> content
 */
export function testAccountSiteFiles ({ appId = 'keys.fixture.example', version = '1.0.0', others = [], firstListHeld = false, firstListFails = false, ...account } = {}) {
  const files = testAccountFiles()
  if (firstListFails) files['account.js'] = `window.accountFirstListFails = true\n${files['account.js']}`
  if (firstListHeld) files['account.js'] = `window.accountFirstListHeld = true\n${files['account.js']}`
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Keys fixture',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [testAccount(account), ...others]
    })
  }
}
