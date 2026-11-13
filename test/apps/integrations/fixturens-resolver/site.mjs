// The files of a site that offers one page-hosted name resolver for the namespace .fixturens: a static table of names, each with
// records that point at a content identifier the spec chooses. A spec installs it from a fixture .eth name, restarts the browser,
// and opens a name under .fixturens.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** The namespace the resolver claims. */
export const FIXTURE_NAMESPACE = '.fixturens'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/**
 * @param {{ version?: string, names?: Record<string, { ownerDefault?: { type: string, value: string } | null, records?: Array<{ type: string, value: string }> }>, namespaces?: string[], codes?: string[], title?: string, hosting?: string }} [options]
 *   `names`: the table, by full name (`site.fixturens`); `namespaces`: what the declaration claims, `.fixturens` unless a spec says otherwise;
 *   `codes`: the names codes it provides, `NAMES_0_1` alone unless a spec says otherwise (`NAMES_0_2` is what answers a `web3` record);
 *   `title`: what the integration is called on the Integrations page, so two copies of the site installed from two addresses can be told apart
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function fixturensResolverFiles ({ version = '1.0.0', names = {}, namespaces = [FIXTURE_NAMESPACE], codes = ['NAMES_0_1'], title = 'Fixture names' } = {}) {
  const files = Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
  const assets = [...Object.keys(files), 'records.js'].filter((path) => path !== 'index.html')
  return {
    ...files,
    'records.js': `window.fixtureRecords = ${JSON.stringify(names)}\nwindow.fixtureCodes = ${JSON.stringify(codes)}`,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'fixturens.resolver.example',
      name: 'Fixture names',
      version,
      entry: 'index.html',
      assets,
      capabilities: {},
      integrations: [{ type: 'name-resolution', id: 'fixturens', name: title, namespaces, ...(codes.length === 1 && codes[0] === 'NAMES_0_1' ? {} : { codes }), entry: 'index.html' }]
    })
  }
}
