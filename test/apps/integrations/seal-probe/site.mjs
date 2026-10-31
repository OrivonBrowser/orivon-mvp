// The files of the seal probe's site, read from files/ as the bundle an integration host serves: a page that tries to reach a
// loopback probe in every way a page can, and a service worker that makes one request from inside the worker.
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
export function sealProbeFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

/**
 * The files of a site that offers the probe page as an integration that runs in the background: its manifest declares one
 * `tunnel` whose entry is the probe's page, so an end-to-end run can install it and run its host with no tab of the site open.
 * @returns {Record<string, string>} path -> content
 */
export function sealProbeSiteFiles ({ version = '1.0.0' } = {}) {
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
      integrations: [{ type: 'tunnel', id: 'probe', name: 'Probe tunnel', kinds: ['tcp'], entry: 'index.html', background: true }]
    })
  }
}
