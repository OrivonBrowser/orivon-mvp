// The files of a site that offers one page-hosted name resolver for the namespace .fixturens: a static table of names, each with
// records that point at a content identifier the spec chooses. A spec installs it from a fixture .eth name
// and opens a name under .fixturens.
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** The namespace the resolver claims. */
export const FIXTURE_NAMESPACE = '.fixturens'

/**
 * @param {{ appId?: string, contracts?: unknown[], gateways?: Array<{ host: string, namespace: string }>, version?: string, uses?: Array<{ code: string, why: string, optional?: boolean }>, reads?: { code: string, fn: string, args?: unknown[] }, names?: Record<string, { ownerDefault?: { type: string, value: string } | null, records?: Array<{ type: string, value: string }>, claim?: { by: string, proven: boolean, block?: number } }>, namespaces?: string[], accounts?: Record<string, Record<string, string>>, title?: string, hosting?: string, codes?: string[], claim?: { by: string, proven: boolean, block?: number }, delayMs?: number, hold?: boolean, serial?: boolean, atOnce?: number, acceptsAnyChange?: boolean }} [options]
 *   `appId`: the package name the manifest declares, `fixturens.resolver.example` unless a spec adds two copies of the site to one browser, which then differ in it (the first to add a package name holds it);
 *   `names`: the table, by full name (`site.fixturens`), each with the `claim` its answers write when it is not the resolver's; `namespaces`: what the declaration claims, `.fixturens` unless a spec says otherwise;
 *   `accounts`: what `NAMES_PAY_0_1` answers, by full name and then coin type (`{ 'shop.fixturens': { 60: '0xabc...' } }`), written as given;
 *   `title`: what the integration is called on the Integrations page, so two copies of the site installed from two addresses can be told apart;
 *   `codes`: the names codes the declaration lists and the page provides, none listed (so `NAMES_0_1`) unless a spec says otherwise;
 *   `claim`: the provenance the page writes in every answer, `{ by: 'Fixture names', proven: false }` unless a spec says otherwise;
 *   `delayMs`: how long a name that starts with `slow-` waits before it is answered, none unless a spec says otherwise;
 *   `hold`: a name that starts with `slow-` waits, after that, until the spec calls `releaseSlow` in the page;
 *   `serial`: the page answers one call at a time, in the order they arrived;
 *   `atOnce`: how many calls the page tells the browser it answers at once, nothing said unless a spec says otherwise;
 *   `acceptsAnyChange`: `setRecord` answers every change it is handed, one the module's vectors call invalid included, which a resolver that passes its install tests never does;
 *   `contracts`: the contracts the declaration lists for the name system's calls, none unless a spec says otherwise;
 *   `gateways`: the web hosts the declaration lists as serving its names, none unless a spec says otherwise;
 *   `uses`: the codes the resolver declares it may ask for;
 *   `reads`: a call the resolver makes inside every `resolve` it answers, through the handle of `code` (declared in `uses`), kept with what came back for a spec to read with `askedReads`
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function fixturensResolverFiles ({ appId = 'fixturens.resolver.example', version = '1.0.0', names = {}, namespaces = [FIXTURE_NAMESPACE], accounts, title = 'Fixture names', codes, claim, delayMs, hold, serial, atOnce, acceptsAnyChange, contracts, gateways, uses = undefined, reads = undefined } = {}) {
  const files = siteFiles(ROOT)
  const assets = [...Object.keys(files), 'records.js'].filter((path) => path !== 'index.html')
  return {
    ...files,
    'records.js': [
      `window.fixtureRecords = ${JSON.stringify(names)}`,
      ...(codes === undefined ? [] : [`window.fixtureCodes = ${JSON.stringify(codes)}`]),
      ...(accounts === undefined ? [] : [`window.fixtureAccounts = ${JSON.stringify(accounts)}`]),
      ...(claim === undefined ? [] : [`window.fixtureClaim = ${JSON.stringify(claim)}`]),
      ...(delayMs === undefined ? [] : [`window.fixtureDelayMs = ${JSON.stringify(delayMs)}`]),
      ...(hold === true ? ['window.fixtureHold = true'] : []),
      ...(serial === true ? ['window.fixtureSerial = true'] : []),
      ...(atOnce === undefined ? [] : [`window.fixtureAtOnce = ${JSON.stringify(atOnce)}`]),
      ...(acceptsAnyChange === true ? ['window.fixtureAcceptsAnyChange = true'] : []),
      ...(reads === undefined ? [] : [`window.fixtureReads = ${JSON.stringify(reads)}`])
    ].join('\n'),
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Fixture names',
      version,
      entry: 'index.html',
      assets,
      capabilities: {},
      integrations: [{ type: 'name-resolution', id: 'fixturens', name: title, namespaces, ...(codes === undefined ? {} : { codes }), ...(contracts === undefined ? {} : { contracts }), ...(gateways === undefined ? {} : { gateways }), entry: 'index.html', ...(uses === undefined ? {} : { uses }) }]
    })
  }
}
