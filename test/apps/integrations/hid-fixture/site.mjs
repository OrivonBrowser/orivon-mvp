// The files of a site that offers one Account whose declaration asks for USB devices and names a panel page, `panel.html`, and the
// declaration as a map.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function hidFixtureFiles () {
  return siteFiles(ROOT)
}

/** The Account of the fixture; `hid` is the devices it asks for (none when null). */
export function hidAccount ({ hid = [{ vendorId: 0x1209 }] } = {}) {
  return {
    type: 'account',
    id: 'usbkey',
    name: 'Fixture USB Key',
    hosting: 'page',
    entry: 'index.html',
    panel: 'panel.html',
    ...(hid === null ? {} : { capabilities: { devices: { hid } } }),
    descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } }]
  }
}

/**
 * The files of a site that offers the Account.
 * @param {{ version?: string, hid?: object[] | null }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function hidFixtureSiteFiles ({ version = '1.0.0', hid = [{ vendorId: 0x1209 }] } = {}) {
  const files = hidFixtureFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'usb.fixture.example',
      name: 'USB fixture',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [hidAccount({ hid })]
    })
  }
}
