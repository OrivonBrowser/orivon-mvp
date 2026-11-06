// The files of a site whose integration spends a metered amount: it defines METER_0_1@meters.eth, whose group `spend` is metered in
// tokens, and offers one page that answers it and records every call it is asked. Read from files/, with the hash the declaration
// states worked out from the bytes, so it cannot drift.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const METER_SITE = 'meters.eth'
export const METER_CODE = 'METER_0_1@meters.eth'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function meterSiteFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), new Uint8Array(readFileSync(path))]))
}

/**
 * The declarations of the site: the standard, and the page that answers it.
 * @returns {object[]}
 */
export function meterSiteIntegrations () {
  const files = meterSiteFiles()
  return [
    { type: 'standard', id: 'meter-standard', name: 'Metered tokens standard', code: METER_CODE, module: 'standards/meter-0-1.json', hash: sha256(files['standards/meter-0-1.json']) },
    { type: 'network-node', id: 'meter', name: 'Meter node', codes: [METER_CODE], entry: 'node.html' }
  ]
}

/**
 * The site as a bundle: every file under files/ and the manifest that declares the integrations.
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function meterSiteBundle ({ version = '1.0.0' } = {}) {
  const files = meterSiteFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'meters.example',
      name: 'Meters site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: [METER_CODE],
      integrations: meterSiteIntegrations()
    })
  }
}
