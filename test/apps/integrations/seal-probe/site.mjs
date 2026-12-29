// The files of the seal probe's site, read from files/ as the bundle an integration host serves: a page that tries to reach a
// loopback probe in every way a page can, and a service worker that makes one request from inside the worker.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function sealProbeFiles () {
  return siteFiles(ROOT)
}

/**
 * The files of a site that offers the probe page as an integration that runs in the background: its manifest declares one
 * `tunnel` whose entry is the probe's page, so an end-to-end run can install it and run its host with no tab of the site open.
 * `capabilities` are what that declaration asks for, for a spec that needs a tunnel with a socket kind.
 * @param {{ version?: string, capabilities?: object }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function sealProbeSiteFiles ({ version = '1.0.0', capabilities } = {}) {
  const { '.well-known/orivon.json': _bundleManifest, ...files } = sealProbeFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'seal.probe.example',
      name: 'Probe site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'tunnel', id: 'probe', name: 'Probe tunnel', kinds: ['tcp'], entry: 'index.html', background: true, ...(capabilities === undefined ? {} : { capabilities }) }]
    })
  }
}
