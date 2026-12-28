// The files of a site that opens the links of one scheme: its page keeps each link the browser sends it, and its manifest declares the
// scheme as a `link-scheme` integration with an empty `capabilities` list, so installing the row is all that makes it a candidate for the
// scheme. The options name the app, the integration and the scheme, so two sites can declare the same one.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const FIXTURE_LINK_SCHEME = 'fixlink'

/**
 * @param {{ version?: string, appId?: string, integrationId?: string, name?: string, scheme?: string }} [options]
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function fixtureLinkSchemeSiteFiles (options = {}) {
  const { version = '1.0.0', appId = 'fixture.link.example', integrationId = 'fixlink', name = 'Link app', scheme = FIXTURE_LINK_SCHEME } = options
  const files = Object.fromEntries(Object.entries(siteFiles(ROOT)).map(([path, text]) => [path, text.replace('__SCHEME__', scheme)]))
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: `${name} site`,
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'link-scheme', id: integrationId, name, schemes: [scheme] }]
    })
  }
}
