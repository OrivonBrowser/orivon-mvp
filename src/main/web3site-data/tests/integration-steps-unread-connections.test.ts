import { describe, expect, it, vi } from 'vitest'
import { createConnectionsOwed } from '../../integrations/connections-owed.js'
import { ConnectionsNotRead } from '../../wallet/connections.js'
import { deleteSiteData } from '../delete-site-data.js'
import { CONNECTIONS_NOT_READ_WORDS, integrationSteps } from '../integration-steps.js'

// What a Delete says when the wallet could not read the file it forgets from: the step fails, a second Delete cannot help until the file
// is set aside, so the words are a whole sentence that says what stayed and what to do, and never "Try again".
const ORIGIN = 'https://site.example'

function stepsOver (connections: { forget: () => void, forgetPrincipals: () => void }) {
  return integrationSteps({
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
    owed: createConnectionsOwed({ userData: undefined }),
    setAsideChosen: false,
    setAside: async () => ({ ok: true })
  })
}

const unread = (): never => { throw new ConnectionsNotRead('the site connections file is not one this version reads, so nothing was forgotten') }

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
})
