// The files of a site that offers one Account whose declaration names a panel page, `panel.html`, and the declaration as a map.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function panelFixtureFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

/** The Account of the fixture; `keyHeld` is where its keys live, `panel` the page it names (none when null). */
export function panelAccount ({ keyHeld = 'device', panel = 'panel.html' } = {}) {
  return {
    type: 'account',
    id: 'ledger',
    name: 'Fixture Ledger',
    hosting: 'page',
    entry: 'index.html',
    ...(panel === null ? {} : { panel }),
    descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: keyHeld }, context: { chain: 'ethereum', maxPayloadSize: 4096 } }]
  }
}

/**
 * The files of a site that offers the Account (and `others`, other declarations beside it).
 * @param {{ version?: string, panel?: string | null, keyHeld?: string, others?: object[] }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function panelFixtureSiteFiles ({ version = '1.0.0', panel = 'panel.html', keyHeld = 'device', others = [] } = {}) {
  const files = panelFixtureFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'panel.fixture.example',
      name: 'Panel fixture',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [panelAccount({ keyHeld, panel }), ...others]
    })
  }
}
