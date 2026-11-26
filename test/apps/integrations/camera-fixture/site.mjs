// The files of a site that offers one Account whose declaration holds its keys on this computer, declares the camera and names a panel page,
// `panel.html`, and the declaration as a map.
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
export function cameraFixtureFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

/** The Account of the fixture; `camera` says whether it declares the camera. */
export function cameraAccount ({ camera = true } = {}) {
  return {
    type: 'account',
    id: 'camkey',
    name: 'Fixture Camera Account',
    hosting: 'page',
    entry: 'index.html',
    panel: 'panel.html',
    ...(camera ? { camera: true } : {}),
    descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'here' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } }]
  }
}

/**
 * The files of a site that offers the Account.
 * @param {{ version?: string, camera?: boolean }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function cameraFixtureSiteFiles ({ version = '1.0.0', camera = true } = {}) {
  const files = cameraFixtureFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'camera.fixture.example',
      name: 'Camera fixture',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [cameraAccount({ camera })]
    })
  }
}
