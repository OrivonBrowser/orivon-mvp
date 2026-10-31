// The files of a site that brings a bitcoin price feed of its own, which it lets the person run for the site alone, and a node it
// does not. The page asks for BTC_PRICE_0_1 when a spec posts it a message (files/app.js); the feed is the page files/price.html.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** The declarations, by the id a spec names them with. */
export const DECLARATIONS = Object.freeze({
  price: { type: 'network-node', id: 'price', name: 'Site price feed', codes: ['BTC_PRICE_0_1'], entry: 'price.html', onTheFly: true },
  plain: { type: 'network-node', id: 'plain', name: 'Site Bitcoin node', codes: ['BTC_NET_0_1'], entry: 'price.html' }
})

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/**
 * @param {{ id?: string, version?: string, net?: boolean, declare?: Array<keyof typeof DECLARATIONS> | Array<Record<string, unknown>> }} [options]
 *   `id`: the app id, so several sites of one run differ; `net`: the manifest declares one `https.connect` capability, so the first visit asks and the site is registered as an app; `declare`: which declarations the manifest carries, by id or written out, all by default and none for a site that brings nothing
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function onTheFlySiteFiles ({ id = 'price.site.example', version = '1.0.0', net = false, declare = ['price', 'plain'] } = {}) {
  const files = Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
  const integrations = declare.map((each) => typeof each === 'string' ? DECLARATIONS[each] : each)
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id,
      name: 'Price site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: net ? { net: { https: { connect: ['api.example.com:443'] } } } : {},
      ...(integrations.length === 0 ? {} : { integrations })
    })
  }
}
