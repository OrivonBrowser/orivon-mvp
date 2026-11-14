// The files of a site that offers a protocol for the scheme `fixproto`: a page that serves the names of a table in its bundle, with no
// network of its own. The options name the app, the protocol and its scheme (or `schemes`, a list of them), so two sites can offer the same scheme, and make the page answer where
// the standard has it refuse (`lax`), add a second declaration for a scheme no integration may serve (`reserved`) or mark the protocol to run for the
// site's own pages alone (`onTheFly`) or declare the servers it reaches (`net`); `links.html` is the page of the site that links to the scheme.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const FIXTURE_SCHEME = 'fixproto'
export const RESERVED_SCHEME = 'https'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/**
 * @param {{ version?: string, appId?: string, protocolId?: string, protocolName?: string, scheme?: string, schemes?: string[], lax?: boolean, reserved?: boolean, onTheFly?: boolean, slowMs?: number, net?: Array<{ server: string, optional?: boolean, why: string }>, table?: Record<string, Record<string, { status: number, type: string, body: string }>> }} [options] `net`: the `net` list the protocol declares (absent: it declares none); `table`: the pages served, replacing the one in the bundle; `slowMs`: how long the name `slow` takes to mount
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function fixtureProtocolSiteFiles (options = {}) {
  const { net, version = '1.0.0', appId = 'fixture.protocol.example', protocolId = 'fix', protocolName = 'Fixture protocol', scheme = FIXTURE_SCHEME, schemes, lax = false, reserved = false, onTheFly = false, slowMs = 4000, table } = options
  const served = schemes ?? [scheme]
  const files = {
    ...Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')])),
    'config.js': `window.PROTOCOL_CONFIG = ${JSON.stringify({ scheme: served[0], schemes: served, lax, slowMs })}\n`,
    ...(table === undefined ? {} : { 'table.js': `window.PROTOCOL_TABLE = ${JSON.stringify(table)}\n` })
  }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: `${protocolName} site`,
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'protocol', id: protocolId, name: protocolName, schemes: served, entry: 'index.html', ...(onTheFly ? { onTheFly: true } : {}), ...(net === undefined ? {} : { net }) },
        ...(reserved ? [{ type: 'protocol', id: 'reserved', name: 'Reserved protocol', schemes: [RESERVED_SCHEME], entry: 'index.html' }] : [])
      ]
    })
  }
}
