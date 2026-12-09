// What the specs of the marks on the Integrations page share: a Web3 Score provider that judges integrations (its `integration`
// buckets, and optionally its `marks.json`), the built-ins and the installed integration it judges, and a reader for the marks a
// row, or the page of one integration, wears. The provider is a plain static server on loopback, as a static build of
// web3-score-manager is; the profile sets the retired web3.scoreProvider key, which the migration turns into the one provider on,
// or installs two providers in the person's order, one of which can hold its answer back.
import { createServer } from 'node:https'
import type { RequestListener, Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect } from 'vitest'
import { integrationIdOf } from '../../src/trust/integration-subject.js'
import type { Integration } from '../../src/contracts/index.js'
import { loadEntryId } from '../../src/protocols/resolution/load-order.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'
import { FRESH_ROW_IDS } from '../support/load-order-support.js'
import { isPacketRow, packetIntegrationId } from '../support/preinstalled-packets.js'
import { CODE, FEEDS_PATH, SITE, builtIn, installedRow, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { bucketOf, listen } from '../web3/score-provider-support.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { providerRows } from './score-providers-support.js'

export const PROVIDER_NAME = 'Marking provider'

/** Built-ins that answer one code, in the order a person sees them, and what the provider says of each. */
export const ALPHA = builtIn('Alpha feed', 'network-node', CODE)
export const BETA = builtIn('Beta feed', 'network-node', CODE)
export const GAMMA = builtIn('Gamma feed', 'network-node', CODE)
export const QUIET = builtIn('Quiet feed', 'network-node', CODE)
export const BUILT_INS = [ALPHA, BETA, GAMMA, QUIET]
export { FEEDS_PATH }

/** An installed network node whose site's bundle was pinned: the provider files it under that bundle and its declaration id. */
export const DESK: Integration = { type: 'network-node', id: 'desk', name: 'Price desk', codes: [CODE] }
export const DESK_ID = `${SITE}#desk`
const DESK_BUNDLE = 'ab'.repeat(32)

/** What a provider says of one integration. */
export interface Verdict {
  readonly level: number
  readonly mark?: string
  readonly warnings?: readonly { readonly kind: string, readonly note?: string }[]
}

export const VERDICTS: Readonly<Record<string, Verdict>> = {
  [integrationIdOf({ kind: 'builtin', rowId: ALPHA.id }) ?? '']: { level: 4, mark: 'audited' },
  [integrationIdOf({ kind: 'builtin', rowId: BETA.id }) ?? '']: { level: 3 },
  [integrationIdOf({ kind: 'builtin', rowId: GAMMA.id }) ?? '']: { level: 1 },
  [`integration:${DESK_BUNDLE}#desk`]: { level: 2, warnings: [{ kind: 'malware' }] }
}

/** The rows of a fresh profile's Loading table that a packet of the build brought, in the table's order. */
const PACKET_ROWS: readonly string[] = FRESH_ROW_IDS.filter((id) => isPacketRow({ id }))
/** Two packet rows the Loading specs tell apart: the first of the table, which the provider judges, and the last, which it leaves unjudged. They are rows of two integrations. */
export const JUDGED_ROW = PACKET_ROWS[0] ?? ''
export const UNJUDGED_ROW = PACKET_ROWS.at(-1) ?? ''

/** The id a provider files the integration a packet row belongs to under: `integration:<bundle hash>#<declaration id>`, the bundle hash read from the files the build embedded for the packet. */
async function integrationOfRow (row: string): Promise<string> {
  const packet = PREINSTALLED_PACKETS.find((each) => row.startsWith(`${originOf(each)}#`))
  if (packet === undefined) throw new Error(`no packet of the build brings the row ${row}`)
  return await packetIntegrationId(packet, row.slice(originOf(packet).length + 1).split('@')[0] ?? '')
}

/** The sources of the Loading table the provider judges: the engine rows and the integration of `JUDGED_ROW`; `UNJUDGED_ROW` and the owner's record are left unjudged. */
export const loadVerdicts = async (): Promise<Readonly<Record<string, Verdict>>> => {
  const judged = await integrationOfRow(JUDGED_ROW)
  if (PACKET_ROWS.length < 2 || judged === await integrationOfRow(UNJUDGED_ROW)) throw new Error(`the build's fresh Loading table holds no two packet rows of different integrations (${JSON.stringify(PACKET_ROWS)})`)
  return {
    [judged]: { level: 4 },
    [integrationIdOf({ kind: 'builtin', rowId: loadEntryId('https') }) ?? '']: { level: 3 },
    [integrationIdOf({ kind: 'builtin', rowId: loadEntryId('http') }) ?? '']: { level: 1, warnings: [{ kind: 'malware' }] }
  }
}

/** An installed node that calls a code nothing answers, so the Health view has a card for it; its site's bundle was pinned, and the provider judges it with a warning. */
export const NEEDY: Integration = { type: 'network-node', id: 'needy', name: 'Needy desk', codes: [CODE], uses: [{ code: 'XMR_0_1', why: 'Pays in Monero' }] }
export const NEEDY_ID = `${SITE}#needy`
const NEEDY_BUNDLE = 'cd'.repeat(32)

/** A second installed node that calls the same code nothing answers, so the Health view has a card of the other grade for it too; its site's bundle was pinned, and the provider judges it without a warning. */
export const OTHER: Integration = { type: 'network-node', id: 'other', name: 'Other desk', codes: [CODE], uses: [{ code: 'XMR_0_1', why: 'Pays in Monero' }] }
export const OTHER_ID = `${SITE}#other`
const OTHER_BUNDLE = 'ef'.repeat(32)

/** What the provider says of the cards the Health view draws: the first installed node that cannot answer, with a warning, and the second one, without. */
export const healthVerdicts = async (): Promise<Readonly<Record<string, Verdict>>> => ({
  [`integration:${NEEDY_BUNDLE}#needy`]: { level: 2, warnings: [{ kind: 'malware' }] },
  [`integration:${OTHER_BUNDLE}#other`]: { level: 4 }
})

/** A provider that names itself `name`, is served over TLS with `tls` (an installed provider's address must be https) and, with `hold`, answers no request for the file of the bucket `hold.bucket` until `hold.until` settles. */
export interface ProviderOptions {
  readonly name?: string
  readonly tls?: { readonly cert: string, readonly key: string }
  readonly hold?: { readonly bucket: string, readonly until: Promise<void> }
}

/** What a spec closes a provider by. */
export type Closable = Pick<Server, 'close'>

async function listenTls (tls: { cert: string, key: string }, handler: RequestListener): Promise<{ server: Closable, port: number }> {
  const server = createServer(tls, handler)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as AddressInfo).port }
}

/** The file name the provider files `DESK` under, and what two providers say of it: the first rates it Level 3, the second Level 4 with a warning. */
export const DESK_KEY = `integration:${DESK_BUNDLE}#desk`
export const FIRST_OF_TWO: Readonly<Record<string, Verdict>> = { [DESK_KEY]: { level: 3 } }
export const SECOND_OF_TWO: Readonly<Record<string, Verdict>> = { [DESK_KEY]: { level: 4, warnings: [{ kind: 'malware' }] } }

/** The provider's files: its description, the `integration` bucket of each verdict, and `marks` when it publishes any. */
export async function startProvider (asked: string[], verdicts: Readonly<Record<string, Verdict>> = VERDICTS, marks?: string, options: ProviderOptions = {}): Promise<{ server: Closable, port: number, address: string }> {
  const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: options.name ?? PROVIDER_NAME, bucketHexChars: 2 })]])
  if (marks !== undefined) files.set('/score/marks.json', marks)
  const buckets = new Map<string, unknown[]>()
  for (const [id, verdict] of Object.entries(verdicts)) {
    const { level, ...extra } = verdict
    const entries = buckets.get(bucketOf(id)) ?? []
    entries.push({ id, name: 'Feed', evaluated: '2026-11-05', trustlessity: { level }, ...extra })
    buckets.set(bucketOf(id), entries)
  }
  for (const [bucket, entries] of buckets) files.set(`/score/integration/${bucket}.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'integration', bucket, entries }))
  const handler: RequestListener = (req, res) => {
    const path = req.url ?? ''
    asked.push(path)
    const reply = (): void => {
      const body = files.get(path)
      if (body === undefined) res.writeHead(404).end()
      else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
    }
    if (options.hold !== undefined && path === `/score/integration/${options.hold.bucket}.json`) void options.hold.until.then(reply)
    else reply()
  }
  const { server, port } = options.tls === undefined ? await listen(handler) : await listenTls(options.tls, handler)
  return { server, port, address: `${options.tls === undefined ? 'http' : 'https'}://127.0.0.1:${String(port)}/score` }
}

/** The profile a spec starts from: the built-ins and the installed integration above, and the provider as the one the person chose. */
export function seedMarkedProfile (address: string): (dir: string) => Promise<void> {
  return async (dir) => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': address } }))
    seedInstalled(dir, [installedRow(DESK, CODE)], [], BUILT_INS)
    seedGrant(dir, DESK, { bundleHash: `sha256:${DESK_BUNDLE}` })
  }
}

/** The profile of the Health view's cards: the provider as the one the person chose, and `NEEDY` and `OTHER` installed under their site's pinned bundles. */
export function seedNeedyProfile (address: string): (dir: string) => Promise<void> {
  return seedProviderProfile(address, (dir) => {
    seedInstalled(dir, [installedRow(NEEDY, CODE), installedRow(OTHER, CODE)], [], BUILT_INS)
    seedGrant(dir, NEEDY, { bundleHash: `sha256:${NEEDY_BUNDLE}` })
    seedGrant(dir, OTHER, { bundleHash: `sha256:${OTHER_BUNDLE}` })
  })
}

/** The profile of two providers in the person's order, the first one first, with `DESK` installed under its site's pinned bundle. The launch lists no packet (`writeListing([], [])`), so no provider the build lists is added beside the two. */
export function seedTwoProvidersProfile (first: string, second: string, names: readonly [string, string]): (dir: string) => Promise<void> {
  return async (dir) => {
    await mkdir(dir, { recursive: true })
    const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
    service.seedBuiltIns(BUILT_INS)
    for (const row of [installedRow(DESK, CODE), ...providerRows([{ address: first }, { address: second }], names)]) expect(service.install(row).ok).toBe(true)
    seedGrant(dir, DESK, { bundleHash: `sha256:${DESK_BUNDLE}` })
  }
}

/** A profile that starts with the provider as the one the person chose, and nothing else of the registry's: the built-ins are the browser's own. */
export function seedProviderProfile (address: string, then?: (dir: string) => void | Promise<void>): (dir: string) => Promise<void> {
  return async (dir) => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': address } }))
    await then?.(dir)
  }
}

/** One drawn mark: what it says, its names, the look the provider gave it and whether it carries the red "!". */
export interface DrawnRowMark {
  readonly text: string
  readonly mark: string
  readonly name: string
  readonly title: string
  readonly look: string | null
  readonly tone: string
  readonly warned: boolean
}

/** What one drawn mark reports of itself, as a function the page runs on each `.web3-mark`. */
const DRAW = `(el) => ({
  text: el.textContent ?? '',
  mark: el.getAttribute('data-mark') ?? '',
  name: el.getAttribute('aria-label') ?? '',
  title: el.getAttribute('title') ?? '',
  look: el.getAttribute('data-look'),
  tone: el.style.getPropertyValue('--tone'),
  warned: el.hasAttribute('data-warned')
})`

const READ = `(row) => {
  const scope = row === null
    ? document.querySelector('.entry-head')
    : Array.from(document.querySelectorAll('.irow')).find((each) => each.querySelector('.row-name')?.textContent === row)
  return Array.from(scope?.querySelectorAll('.web3-mark') ?? [], ${DRAW})
}`

/** The marks drawn inside `scope` (a row of the Loading table, a card of the Extensions type), in the order drawn. */
export async function marksIn (scope: Locator): Promise<DrawnRowMark[]> {
  return await scope.locator('.web3-mark').evaluateAll((marks): DrawnRowMark[] => marks.map((el) => ({
    text: el.textContent ?? '',
    mark: el.getAttribute('data-mark') ?? '',
    name: el.getAttribute('aria-label') ?? '',
    title: el.getAttribute('title') ?? '',
    look: el.getAttribute('data-look'),
    tone: (el as HTMLElement).style.getPropertyValue('--tone'),
    warned: el.hasAttribute('data-warned')
  })))
}

/** The marks the row named `row` wears in the list on the page, in the order drawn; with no `row`, the marks in the header of the page of one integration. */
export async function marksOf (page: Page, row: string | null): Promise<DrawnRowMark[]> {
  return await page.evaluate(`(${READ})(${JSON.stringify(row)})`) as DrawnRowMark[]
}
