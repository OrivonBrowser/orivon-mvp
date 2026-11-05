// The files of a site that offers a payment facilitator, and the declarations as a list. The site defines `TESTSWAP_NET_0_1@testswap.eth`, a network node
// (a page) answers it, and the facilitator (another page) uses it for its prices and orders: the three are installed in one step, and the facilitator
// reaches its own service through the node and through nothing else. The hashes in the declarations are worked out from the files.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const SWAP_SITE = 'testswap.eth'
export const SWAP_ORIGIN = `https://${SWAP_SITE}`
export const SWAP_CODE = 'TESTSWAP_NET_0_1@testswap.eth'
export const SWAP_STANDARD = 'standards/testswap-net-0-1.json'
export const SWAP_PRINCIPAL = `integration:${SWAP_ORIGIN}#testswap`
export const SWAP_NODE_PRINCIPAL = `integration:${SWAP_ORIGIN}#testswap-node`

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function swapFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

const DEFAULT_USES = [{ code: SWAP_CODE, why: 'To ask the Test Swap node for prices and to open its orders.' }]

/**
 * The payment facilitator alone.
 * @param {{ legs?: string[], uses?: object[] }} [options]
 * @returns {object}
 */
export function swapPayment ({ legs = ['swap:ETH>USDC'], uses = DEFAULT_USES } = {}) {
  return { type: 'payment', id: 'testswap', name: 'Test Swap', legs, hosting: 'page', entry: 'facilitator.html', ...(uses.length === 0 ? {} : { uses }) }
}

/**
 * The three declarations of the site.
 * @param {Parameters<typeof swapPayment>[0]} [options]
 * @returns {object[]}
 */
export function swapIntegrations (options = {}) {
  const files = swapFiles()
  return [
    { type: 'standard', id: 'testswap-standard', name: 'Test Swap network standard', code: SWAP_CODE, module: SWAP_STANDARD, hash: sha256(files[SWAP_STANDARD] ?? '') },
    { type: 'network-node', id: 'testswap-node', name: 'Test Swap node', codes: [SWAP_CODE], hosting: 'page', entry: 'node.html' },
    swapPayment(options)
  ]
}

/**
 * The site as a bundle: every file under files/ and the manifest that declares its integrations.
 * @param {{ version?: string, integrations?: object[] }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function swapSiteFiles ({ version = '1.0.0', integrations = swapIntegrations() } = {}) {
  const files = swapFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'testswap.fixture.example',
      name: 'Test Swap',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations
    })
  }
}
