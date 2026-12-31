// The files of a site that offers one page-hosted name resolver that answers NAMES_0_3 with the address of a server, for a namespace a spec
// names (`*`, or a top-level domain the internet's DNS answers such as `.com`): a static table of names, each with the address of the server
// that should answer for it. A spec installs it from a fixture .eth name and places it above or below the engine row Chromium.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/**
 * @param {{ version?: string, addresses?: Record<string, string>, namespaces?: string[], title?: string, writtenAs?: import('../../../../src/contracts/index.js').NameForm[] }} [options]
 *   `addresses`: the table, by full name (`www.example-web2.test`), each the address of the server that answers for it;
 *   `namespaces`: what the declaration claims, `*` unless a spec says otherwise;
 *   `title`: what the integration is called on the Integrations page, so two copies of the site installed from two addresses can be told apart;
 *   `writtenAs`: how people write its names when they are not hosts; left out, the declaration says nothing of it
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function web2ResolverFiles ({ version = '1.0.0', addresses = {}, namespaces = ['*'], title = 'Web2 names', writtenAs } = {}) {
  const files = siteFiles(ROOT)
  const assets = [...Object.keys(files), 'records.js'].filter((path) => path !== 'index.html')
  return {
    ...files,
    'records.js': `window.fixtureAddresses = ${JSON.stringify(addresses)}`,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'web2names.resolver.example',
      name: 'Web2 names',
      version,
      entry: 'index.html',
      assets,
      capabilities: {},
      integrations: [{ type: 'name-resolution', id: 'web2names', name: title, namespaces, codes: ['NAMES_0_3'], entry: 'index.html', ...(writtenAs === undefined ? {} : { writtenAs }) }]
    })
  }
}
