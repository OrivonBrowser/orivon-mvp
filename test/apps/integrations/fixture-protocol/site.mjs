// The files of a site that offers a protocol for the scheme `fixproto`: a page that serves the names of a table in its bundle, with no
// network of its own. The options name the app, the protocol and its scheme (or `schemes`, a list of them), so two sites can offer the same scheme, and make the page answer where
// the standard has it refuse (`lax`), add a second declaration for a scheme no integration may serve (`reserved`) or mark the protocol to run for the
// site's own pages alone (`onTheFly`) or declare the network kinds it asks for (`capabilities`); `links.html` is the page of the site that links to the scheme. `loadRows` gives the protocol a
// row under "Load sites from" (`FIXTURE_ROW` is one), read by a page that reports the identity of the record type the row loads (`rowIdentity`).
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const FIXTURE_SCHEME = 'fixproto'
export const RESERVED_SCHEME = 'https'

/** The file a name's record names when it is read through `FIXTURE_ROW`: the address the page serves, in the form an `ethfs` record writes it. */
export const FIXTURE_ROW_POINTER = `0x${'f1'.repeat(20)}`
/** The record type `FIXTURE_ROW` loads, which is also the identity prefix the page reports for the address it mounts. */
export const FIXTURE_ROW_RECORD = 'ethfs'
/** A row of "Load sites from" for the fixture protocol: it joins the part of the order tried first, in the mode On, and loads the records of `FIXTURE_ROW_RECORD`. */
export const FIXTURE_ROW = {
  record: FIXTURE_ROW_RECORD,
  place: 'early',
  mode: 'on',
  source: 'Fixture files',
  note: 'not checked: the fixture protocol says which file it read',
  offer: 'Load from the fixture once',
  yes: 'you said yes to loading it through the fixture protocol, for this one load'
}

/** The record type of `FIXTURE_ENDPOINT_ROW`, and the scheme the protocol that reads it must hold: a server another integration brings is read by the protocol that holds the scheme of its record type's name. */
export const FIXTURE_ENDPOINT_RECORD = 'arw'
/** A row of "Load sites from" for the records of `FIXTURE_ENDPOINT_RECORD`, read through the server another integration brought (`endpointProbe`): the page tells what each read of that server came to. */
export const FIXTURE_ENDPOINT_ROW = {
  record: FIXTURE_ENDPOINT_RECORD,
  place: 'early',
  mode: 'on',
  source: 'Fixture reader',
  note: 'not checked: the fixture protocol says what the server answered',
  offer: 'Load from the fixture once',
  yes: 'you said yes to loading it through the fixture protocol, for this one load'
}

/**
 * The protocol as a second integration of a packet that has an entry page of its own (`nodePortSiteFiles`'s `companion`), so the two are of one origin: its files under names no other page of the packet uses, and
 * its declaration. The options are those of `fixtureProtocolSiteFiles`.
 * @param {Parameters<typeof fixtureProtocolSiteFiles>[0]} options
 * @returns {{ files: Record<string, string>, integration: object }}
 */
export function fixtureProtocolBeside (options) {
  const { '.well-known/orivon.json': manifest, 'index.html': page, 'links.html': _links, ...scripts } = fixtureProtocolSiteFiles(options)
  const [integration] = JSON.parse(manifest).integrations
  const named = Object.keys(scripts).map((path) => [path, `protocol-${path}`])
  return {
    files: {
      'protocol.html': named.reduce((text, [path, beside]) => text.replace(`"/${path}"`, `"/${beside}"`), page),
      ...Object.fromEntries(named.map(([path, beside]) => [beside, scripts[path]]))
    },
    integration: { ...integration, entry: 'protocol.html' }
  }
}

/**
 * @param {{ version?: string, appId?: string, protocolId?: string, protocolName?: string, scheme?: string, schemes?: string[], lax?: boolean, reserved?: boolean, onTheFly?: boolean, slowMs?: number, capabilities?: Record<string, unknown>, loadRows?: Array<Record<string, string>>, rowIdentity?: string, identity?: string, readsEndpoints?: string[], endpointProbe?: { otherOrigin: string }, pointer?: { source: string }, table?: Record<string, Record<string, { status: number, type: string, body: string }>> }} [options] `capabilities`: the `capabilities` the protocol declares, as a site's manifest does (absent: it declares none, and holds no network); `loadRows`: the rows the protocol declares under "Load sites from" (absent: none); `identity`: the record type the protocol declares its addresses name (`ProtocolIntegration.identity`), so it shares an identity with the integration that serves that record type; `rowIdentity`: the record type whose identity the page reports for an address (`ethfs:<40 hexadecimal digits>`), left out to report `<scheme>:<name>`; `table`: the pages served, replacing the one in the bundle; `readsEndpoints`: the record types whose servers other integrations bring that the protocol reads (needs a row of each); `endpointProbe`: the page reads the server of such a row at a mount, and one address of `otherOrigin`, and shows what each read came to; `pointer`: a name the table does not hold points at content that can move, read from `source` (`pointer-source.mjs`, whose address the protocol's `capabilities` must also name) and kept for each space; `slowMs`: how long the name `slow` takes to mount
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function fixtureProtocolSiteFiles (options = {}) {
  const { capabilities, version = '1.0.0', appId = 'fixture.protocol.example', protocolId = 'fix', protocolName = 'Fixture protocol', scheme = FIXTURE_SCHEME, schemes, lax = false, reserved = false, onTheFly = false, slowMs = 4000, table, loadRows, rowIdentity, identity, readsEndpoints, endpointProbe, pointer } = options
  const served = schemes ?? [scheme]
  const files = {
    ...siteFiles(ROOT),
    'config.js': `window.PROTOCOL_CONFIG = ${JSON.stringify({ scheme: served[0], schemes: served, lax, slowMs, ...(rowIdentity === undefined ? {} : { identity: rowIdentity }), ...(endpointProbe === undefined ? {} : { endpointProbe }), ...(pointer === undefined ? {} : { pointer }) })}\n`,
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
        { type: 'protocol', id: protocolId, name: protocolName, schemes: served, entry: 'index.html', ...(identity === undefined ? {} : { identity }), ...(onTheFly ? { onTheFly: true } : {}), ...(capabilities === undefined ? {} : { capabilities }), ...(loadRows === undefined ? {} : { loadRows }), ...(readsEndpoints === undefined ? {} : { readsEndpoints }) },
        ...(reserved ? [{ type: 'protocol', id: 'reserved', name: 'Reserved protocol', schemes: [RESERVED_SCHEME], entry: 'index.html' }] : [])
      ]
    })
  }
}
