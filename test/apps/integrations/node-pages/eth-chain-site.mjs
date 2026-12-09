// The files of a site that offers one page-hosted network node of Ethereum that holds a small chain and mines what it is sent (eth-chain/node.js), and its declaration. The page reads
// the Keccak-256 and the RLP of the fixture Ethereum Crypto's own script (the page is served a copy, so the two are never different), and recovers the sender of a transaction from its
// signature, so the node holds no key.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./eth-chain/', import.meta.url))
const ETHEREUM = new URL('../eth-crypto-fixture/files/ethereum.js', import.meta.url)

/** The id of the integration the site offers. */
export const ETH_CHAIN_NODE_ID = 'node'

/**
 * @param {{ chainId?: number, firstNonce?: number, startBlock?: number, gasPrice?: string }} [options] what the chain starts with (`eth-chain/options.js` says what each is); `gasPrice` is a hexadecimal quantity
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function ethChainPageFiles (options = {}) {
  return { ...siteFiles(ROOT), 'ethereum.js': readFileSync(ETHEREUM, 'utf8'), 'options.js': `window.chainOptions = ${JSON.stringify(options)}\n` }
}

/**
 * The files of a site that offers the page as a network node that declares `ETH_NET_0_1`, both its groups.
 * @param {{ appId?: string, version?: string, chain?: Parameters<typeof ethChainPageFiles>[0] }} [options] `appId`: the package name the manifest declares; `chain`: what the chain starts with
 * @returns {Record<string, string>} path -> content
 */
export function ethChainSiteFiles ({ appId = 'eth.chain.example', version = '1.0.0', chain = {} } = {}) {
  const files = ethChainPageFiles(chain)
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Chain site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'network-node', id: ETH_CHAIN_NODE_ID, name: 'Mined chain node', codes: ['ETH_NET_0_1'], entry: 'index.html' }]
    })
  }
}
