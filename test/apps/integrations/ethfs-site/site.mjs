// The files of the EthFS Web3site, and the manifest that goes with them: a page that uploads files and folders to EthFS, shows the tree
// of what was uploaded, and browses files already on Ethereum, through ETHFS_0_1 alone. The manifest declares the code it uses and a copy of
// the integration that answers it, which runs for this site alone when the browser has none.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

const TYPES = Object.freeze({ html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' })

/** The integration the manifest carries, as `orivon.json` of the app declares it. */
export const DECLARATION = Object.freeze({
  type: 'network-node',
  id: 'ethfs',
  name: 'EthFS from this site',
  hosting: 'page',
  entry: 'node/ethfs-node.html',
  icon: 'icon.svg',
  codes: ['ETHFS_0_1'],
  onTheFly: true,
  uses: [{ code: 'ETH_NET_0_1', why: 'Reads files from the EthFS FileStore through your own Ethereum node, and checks every byte against the address that names it.' }]
})

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** @returns {Record<string, string>} path (no leading slash) -> content, the bundle of the site without its manifest */
export function ethfsBundle () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

/**
 * @param {{ id?: string, version?: string }} [options]  `id`: the app id, so several sites of one run differ
 * @returns {Record<string, string>} path (no leading slash) -> content, with `.well-known/orivon.json`
 */
export function ethfsSiteFiles ({ id = 'eth.orivonstack.ethfs', version = '0.1.0' } = {}) {
  const files = ethfsBundle()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id,
      name: 'Orivon EthFS',
      version,
      domain: 'ethfs.orivonstack.eth',
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: ['ETHFS_0_1'],
      integrations: [DECLARATION]
    })
  }
}

/** The routes of a loopback server (`startAppServer`) that serves the site: `/` is the page, every other file at its own path. */
export function ethfsRoutes () {
  const routes = {}
  for (const [path, body] of Object.entries(ethfsBundle())) {
    const type = TYPES[path.replace(/^.*\./, '')] ?? 'application/octet-stream'
    routes[`/${path}`] = { type, body }
    if (path === 'index.html') routes['/'] = { type, body }
  }
  return routes
}
