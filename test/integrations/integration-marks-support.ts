// What the specs of the marks on the Integrations page share: a Web3 Score provider that judges integrations (its `integration`
// buckets, and optionally its `marks.json`), the built-ins and the installed integration it judges, and a reader for the marks a
// row, or the page of one integration, wears. The provider is a plain static server on loopback, as a static build of
// web3-score-manager is; the profile sets the retired web3.scoreProvider key, which the migration turns into the one provider on.
import type { Server } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { integrationIdOf } from '../../src/trust/integration-subject.js'
import type { Integration } from '../../src/contracts/index.js'
import { CODE, SITE, builtIn, installedRow, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { bucketOf, listen } from '../web3/score-provider-support.js'

export const PROVIDER_NAME = 'Marking provider'

/** Built-ins that answer one code, in the order a person sees them, and what the provider says of each. */
export const ALPHA = builtIn('Alpha feed', 'network-node', CODE)
export const BETA = builtIn('Beta feed', 'network-node', CODE)
export const GAMMA = builtIn('Gamma feed', 'network-node', CODE)
export const QUIET = builtIn('Quiet feed', 'network-node', CODE)
export const BUILT_INS = [ALPHA, BETA, GAMMA, QUIET]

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

/** The provider's files: its description, the `integration` bucket of each verdict, and `marks` when it publishes any. */
export async function startProvider (asked: string[], verdicts: Readonly<Record<string, Verdict>> = VERDICTS, marks?: string): Promise<{ server: Server, port: number, address: string }> {
  const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })]])
  if (marks !== undefined) files.set('/score/marks.json', marks)
  const buckets = new Map<string, unknown[]>()
  for (const [id, verdict] of Object.entries(verdicts)) {
    const { level, ...extra } = verdict
    const entries = buckets.get(bucketOf(id)) ?? []
    entries.push({ id, name: 'Feed', evaluated: '2026-11-05', trustlessity: { level }, ...extra })
    buckets.set(bucketOf(id), entries)
  }
  for (const [bucket, entries] of buckets) files.set(`/score/integration/${bucket}.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'integration', bucket, entries }))
  const { server, port } = await listen((req, res) => {
    asked.push(req.url ?? '')
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  return { server, port, address: `http://127.0.0.1:${String(port)}/score` }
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

const READ = `(row) => {
  const scope = row === null
    ? document.querySelector('.entry-head')
    : Array.from(document.querySelectorAll('.irow')).find((each) => each.querySelector('.row-name')?.textContent === row)
  return Array.from(scope?.querySelectorAll('.web3-mark') ?? [], (el) => ({
    text: el.textContent ?? '',
    mark: el.getAttribute('data-mark') ?? '',
    name: el.getAttribute('aria-label') ?? '',
    title: el.getAttribute('title') ?? '',
    look: el.getAttribute('data-look'),
    tone: el.style.getPropertyValue('--tone'),
    warned: el.hasAttribute('data-warned')
  }))
}`

/** The marks the row named `row` wears in the list on the page, in the order drawn; with no `row`, the marks in the header of the page of one integration. */
export async function marksOf (page: Page, row: string | null): Promise<DrawnRowMark[]> {
  return await page.evaluate(`(${READ})(${JSON.stringify(row)})`) as DrawnRowMark[]
}
