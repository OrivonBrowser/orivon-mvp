// What the specs of a site that a protocol integration serves share: whole sites (a page, its scripts, its manifest) as the mounts of the fixture protocol's table, listed the way the
// build lists a packet, so a launch reads them at `fixproto://<name>/` with nothing else running: no name, no content store, no network. The origin a mount has is
// `https://<name>.fixproto.orivon`; the bar shows `fixproto://<name>/`. The table serves text (a body is sent as UTF-8), and each site holds the declared tree a published site holds
// (`withDeclaredTree`) when it has a manifest, so the browser reads it as it reads one that came from a content store; a site with none is a plain website.
import { fixtureProtocolSiteFiles, FIXTURE_SCHEME } from '../apps/integrations/fixture-protocol/site.mjs'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { listFixtureSite, writeListing } from '../integrations/preinstalled-support.js'
import type { Listing } from '../integrations/preinstalled-support.js'

/** The origin the browser gives the site the protocol serves under `name`. */
export const servedOrigin = (name: string): string => `https://${name}.${FIXTURE_SCHEME}.orivon`
/** The address a person types for the site under `name`, and the one the bar shows once it has loaded. */
export const servedAddress = (name: string, path = ''): string => `${FIXTURE_SCHEME}://${name}/${path}`

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  txt: 'text/plain; charset=utf-8'
}

type Page = { status: number, type: string, body: string }

/** The pages of one mount: each file under its own path, and `index` as the page of `/`. */
function pagesOf (files: Readonly<Record<string, string>>): Record<string, Page> {
  const pages: Record<string, Page> = {}
  for (const [path, body] of Object.entries(files)) pages[path] = { status: 200, type: TYPES[path.split('.').pop() ?? ''] ?? 'text/plain; charset=utf-8', body }
  const entry = pages['index.html']
  if (entry !== undefined) pages['index'] = entry
  return pages
}

/** What a spec chooses besides the sites: how long the mount named `slow` takes to open (the fixture protocol's own default when absent). */
export interface ServedSites { readonly slowMs?: number }

/**
 * The listing a launch is given: a protocol of the scheme `fixproto` that serves each of `sites` (name -> the files of the site, a path without a leading slash and its text) as the mount of that
 * name, and no other packet. A name `slow` takes `slowMs` to open and serves its own files. The dispose function removes the folders the listing wrote.
 */
export async function listServedSites (sites: Readonly<Record<string, Readonly<Record<string, string>>>>, options: ServedSites = {}): Promise<Listing> {
  const table = Object.fromEntries(await Promise.all(Object.entries(sites).map(async ([name, files]) => [name, pagesOf(files['.well-known/orivon.json'] === undefined ? files : await withDeclaredTree({ ...files }))] as const)))
  const protocol = await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'orivon.fixproto', table, ...(options.slowMs === undefined ? {} : { slowMs: options.slowMs }) })) as Record<string, string>
  const packet = await listFixtureSite('fixproto-site.eth', ['fix'], protocol, { kind: 'owner', owner: `0x${'a1'.repeat(20)}` }, 'fixproto')
  return writeListing([], [packet])
}
