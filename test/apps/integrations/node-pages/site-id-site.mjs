// The files of a site whose two integrations record the ids the browser hands them for the sites that call them: it defines RECORDER_0_1@siteids.eth and ECHO_0_1@siteids.eth, and offers a page for each
// (site-id/ says what each does). Read from site-id/, with the hashes the declarations state worked out from the bytes, so they cannot drift.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./site-id/', import.meta.url))

export const SITE_ID_SITE = 'siteids.eth'
export const RECORDER_CODE = 'RECORDER_0_1@siteids.eth'
export const ECHO_CODE = 'ECHO_0_1@siteids.eth'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function siteIdFiles () {
  return siteFiles(ROOT, { bytes: true })
}

/**
 * The declarations of the site: the two standards and the page that answers each, the echo's naming the recorder's code among the codes it uses.
 * @returns {object[]}
 */
export function siteIdIntegrations () {
  const files = siteIdFiles()
  const standard = (id, name, code, path) => ({ type: 'standard', id, name, code, module: path, hash: sha256(files[path]) })
  return [
    standard('recorder-standard', 'Label recorder standard', RECORDER_CODE, 'standards/recorder-0-1.json'),
    standard('echo-standard', 'Label echo standard', ECHO_CODE, 'standards/echo-0-1.json'),
    { type: 'network-node', id: 'recorder', name: 'Label recorder', codes: [RECORDER_CODE], entry: 'recorder.html' },
    { type: 'network-node', id: 'echo', name: 'Label echo', codes: [ECHO_CODE], entry: 'echo.html', uses: [{ code: RECORDER_CODE, why: 'It notes labels with the recorder.' }] }
  ]
}

/**
 * The site as a bundle: every file under site-id/ and the manifest that declares the integrations.
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function siteIdBundle ({ version = '1.0.0' } = {}) {
  const files = siteIdFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'siteids.example',
      name: 'Site ids site',
      version,
      entry: 'index.html',
      assets: Object.entries(files).map(([path]) => path).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: [RECORDER_CODE, ECHO_CODE],
      integrations: siteIdIntegrations()
    })
  }
}
