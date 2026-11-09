import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONNECTIONS_FILE, ConnectionsNotRead, ConnectionsOwed, createConnections } from '../../wallet/connections.js'
import { createTriageStore } from '../../wallet/triage-store.js'
import { deleteSiteData } from '../delete-site-data.js'
import { CONNECTIONS_NOT_READ_WORDS, CONNECTIONS_OWED_DELETE_WORDS, integrationSteps } from '../integration-steps.js'

// What a Delete says when the wallet could not read the file it forgets from: the step fails, a second Delete cannot help until the file
// is set aside, so the words are a whole sentence that says what stayed and what to do, and never "Try again".
const ORIGIN = 'https://site.example'

function stepsOver (connections: { forget: (origin: string, keeping?: readonly string[]) => void, forgetPrincipals: (principals: readonly string[]) => void }) {
  return integrationSteps({
    lastingAddresses: { chosen: false, blocked: () => false, principalsOf: () => [], forget: async () => 'gone', kept: () => {} },
    chosen: [],
    integrations: () => undefined,
    principalsKeepingFor: () => [],
    forgetCodeFiles: async () => {},
    connections: () => ({ ...connections, list: () => [] }),
    choicePrincipals: () => [],
    permissionsFailed: new Set(),
    broker: () => undefined,
    spared: () => {},
    remove: async () => ({ ok: true }),
    releaseIfLast: async () => 'stays',
    holdsFiles: async () => false,
    owed: new Map(),
    setAsideChosen: false,
    setAside: async () => ({ ok: true })
  })
}

const unread = (): never => { throw new ConnectionsNotRead('the site connections file is not one this version reads, so nothing was forgotten') }
const owed = (): never => { throw new ConnectionsOwed('the site connections file is not one this version reads, so the forget is written down') }
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('a Delete while the wallet cannot read its connections file', () => {
  it('reports the wallet step as a sentence of its own, with the way out and no "Try again"', async () => {
    const steps = stepsOver({ forget: unread, forgetPrincipals: unread })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [steps.walletConnections] }, ORIGIN)
    expect(report).toEqual({ ok: false, failed: [], later: [CONNECTIONS_NOT_READ_WORDS] })
    expect(CONNECTIONS_NOT_READ_WORDS).toContain('Wallet > Connections')
    expect(CONNECTIONS_NOT_READ_WORDS).not.toMatch(/try again/i)
    expect(CONNECTIONS_NOT_READ_WORDS).not.toMatch(/while it is listed|listed/)
  })

  it('still names the step for any other failure of the wallet', async () => {
    const steps = stepsOver({ forget: () => { throw new Error('the address choices could not be forgotten: unwritable') }, forgetPrincipals: () => {} })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [steps.walletConnections] }, ORIGIN)
    expect(report).toEqual({ ok: false, failed: ['wallet connections and address choices'] })
  })

  it('reports the wallet step as owed, with what was forgotten and what is left for a start that reads the file', async () => {
    const steps = stepsOver({ forget: owed, forgetPrincipals: owed })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [steps.walletConnections, steps.removedConnections] }, ORIGIN)
    expect(report).toEqual({ ok: false, failed: [], later: [CONNECTIONS_OWED_DELETE_WORDS] })
    expect(CONNECTIONS_OWED_DELETE_WORDS).toContain('Wallet > Connections')
    expect(CONNECTIONS_OWED_DELETE_WORDS).not.toMatch(/try again/i)
    expect(CONNECTIONS_OWED_DELETE_WORDS).not.toBe(CONNECTIONS_NOT_READ_WORDS)
  })

  it('forgets the site from the file at the first start that reads it, over the real store', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-delete-owed-'))
    dirs.push(dir)
    writeFileSync(join(dir, CONNECTIONS_FILE), '{"version":2,"records":[]}')
    const triage = createTriageStore({ log: () => {} })
    const first = createConnections({ dir, triage, log: () => {} })
    const steps = stepsOver(first)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await deleteSiteData({ refusals: [], steps: [steps.walletConnections] }, ORIGIN)).toEqual({ ok: false, failed: [], later: [CONNECTIONS_OWED_DELETE_WORDS] })

    writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, records: [{ principal: ORIGIN, code: 'ETH_0_1', connectedAt: 1, how: 'asked', switchedOff: ['sign'] }] }))
    expect(createConnections({ dir, triage, log: () => {} }).get(ORIGIN, 'ETH_0_1')).toBeUndefined()
  })

  it('says only what a later Delete and Clear data do: Clear data forgets the sites\' own and keeps the integrations\' records', () => {
    expect(CONNECTIONS_NOT_READ_WORDS).toContain('a Delete of the site after that forgets them')
    expect(CONNECTIONS_NOT_READ_WORDS).toContain("Clear data with site settings forgets the site's own")
    expect(CONNECTIONS_NOT_READ_WORDS).not.toContain('or Clear data with site settings, forgets them')
  })
})
