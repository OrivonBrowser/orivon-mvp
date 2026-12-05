// The files of a site that offers one Account whose declaration holds its keys on this computer, declares the camera and names a panel page,
// `panel.html`, and the declaration as a map.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function cameraFixtureFiles () {
  return siteFiles(ROOT)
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
    ...(camera ? { capabilities: { media: { camera: true } } } : {}),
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
