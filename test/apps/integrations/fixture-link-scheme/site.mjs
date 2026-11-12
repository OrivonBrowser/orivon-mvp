// The files of a site that opens the links of one scheme: its page keeps each link the browser sends it, and its manifest declares the
// scheme as a `link-scheme` integration. It asks for a file quota so that it runs as an app once allowed: only an app that holds a grant is offered a
// link, and its page reads the link through `orivon.app`. The options name the app, the integration and the scheme, so two sites can declare the same one.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const FIXTURE_LINK_SCHEME = 'fixlink'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/**
 * @param {{ version?: string, appId?: string, integrationId?: string, name?: string, scheme?: string }} [options]
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function fixtureLinkSchemeSiteFiles (options = {}) {
  const { version = '1.0.0', appId = 'fixture.link.example', integrationId = 'fixlink', name = 'Link app', scheme = FIXTURE_LINK_SCHEME } = options
  const files = Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: `${name} site`,
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: { fs: { quotaBytes: 1024 } },
      integrations: [{ type: 'link-scheme', id: integrationId, name, schemes: [scheme] }]
    })
  }
}
