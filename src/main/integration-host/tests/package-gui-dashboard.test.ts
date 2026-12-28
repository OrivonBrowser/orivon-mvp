// A package whose page is one of its dashboard integrations: the page resolves to that integration, to be opened in a tab of its own, and to no host; an integration that is not under the
// key of a package's page, one that is off, one that is not the file the package names or has no accepted files, and a private window that does not allow it, are not that page.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { PackageRecord } from '../../integrations/package-names.js'
import { ORIGIN, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { packageGuiOf } from '../package-gui-page.js'
import type { PackageGuiPage } from '../package-gui-page.js'

const HASH = 'b'.repeat(64)
const NAME = 'example.site'
const records: Integration = { type: 'dashboard', id: 'records', name: 'Records', entry: 'records.html' }
const node: Integration = { type: 'network-node', id: 'node', name: 'Seed node', codes: ['BTC_NET_0_1'], entry: 'node.html' }

const record = (gui: string): PackageRecord => ({ origin: ORIGIN, name: NAME, title: 'Site', info: { gui } })

async function ask (rows: readonly IntegrationEntry[], gui = 'records.html', over: { readonly privateSession?: boolean, readonly grants?: ReadonlyMap<string, IntegrationGrant> } = {}): Promise<Awaited<ReturnType<typeof packageGuiOf>>> {
  const grants = over.grants ?? new Map(rows.flatMap((row) => row.principal === undefined || row.declaration === undefined ? [] : [[row.principal, grantFor(row.declaration, ORIGIN, { bundleHash: HASH })] as const]))
  const registry = { entries: () => rows, grants: { get: (principal: string) => grants.get(principal) }, holdsUnreadable: () => false, privateSession: over.privateSession === true }
  const names = { of: () => record(gui), list: () => [record(gui)] }
  return await packageGuiOf(registry as unknown as Parameters<typeof packageGuiOf>[0], names, async () => true, NAME)
}

const page = (found: Awaited<ReturnType<typeof packageGuiOf>>): PackageGuiPage => {
  if ('refusal' in found) throw new Error(`refused: ${found.refusal}`)
  return found
}

describe('the page of a package that is a dashboard integration', () => {
  it('is the dashboard\'s own page at the site\'s origin, with no host and the hash of the files the person accepted', async () => {
    const found = page(await ask(seeded(installed(records, 'page:records'))))
    expect(found).toMatchObject({ origin: ORIGIN, url: `${ORIGIN}/records.html`, hosts: [], dashboard: { principal: integrationPrincipal(ORIGIN, 'records'), bundleHash: HASH } })
    expect(found.dashboard?.row.key).toBe('page:records')
  })

  it('is that integration rather than a host of the same site that could draw the file', async () => {
    const found = page(await ask(seeded(installed(node, 'BTC_NET_0_1'), installed(records, 'page:records'))))
    expect(found.hosts).toEqual([])
    expect(found.dashboard?.row.id).toBe(`${ORIGIN}#records`)
  })

  it('is not a dashboard under its own key, even when its entry is the package\'s page: that one is a choice for a new tab, with no host to draw it', async () => {
    expect(await ask(seeded(installed(records, 'dashboard')))).toEqual({ refusal: 'no-host' })
  })

  it('is no page of a package whose page is another file, or whose dashboard is switched off, or whose files the person never accepted', async () => {
    expect(await ask(seeded(installed(records, 'page:records')), 'other.html')).toEqual({ refusal: 'no-host' })
    const off = seeded(installed(records, 'page:records')).map((row) => ({ ...row, state: 'off' as const }))
    expect(await ask(off)).toEqual({ refusal: 'no-host' })
    expect(await ask(seeded(installed(records, 'page:records')), 'records.html', { grants: new Map() })).toEqual({ refusal: 'no-host' })
  })

  it('is not drawn in a private window that does not allow the integration there, and is where the person allowed it', async () => {
    const rows = seeded(installed(records, 'page:records'))
    expect(await ask(rows, 'records.html', { privateSession: true })).toEqual({ refusal: 'no-host' })
    expect(page(await ask(rows.map((row) => ({ ...row, privateWindows: true })), 'records.html', { privateSession: true })).dashboard).toBeDefined()
  })
})
