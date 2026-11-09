import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { CONNECTIONS_FILE, createConnections } from '../../wallet/connections.js'
import type { Connections } from '../../wallet/connections.js'
import { createTriageStore } from '../../wallet/triage-store.js'
import { deleteSiteData } from '../delete-site-data.js'
import { CONNECTIONS_NOT_READ_WORDS, CONNECTIONS_OWED_DELETE_WORDS, integrationSteps } from '../integration-steps.js'
import type { OwedPrincipals } from '../integration-steps.js'

// A Delete over the wallet's real store of connections, across the person's set-aside of the file it could not read: what the removed integration was owed
// is not paid out of the file that replaces it, whose records are the person's since.
const SITE = 'https://site.example'
const X = `${SITE}#x`
const PRINCIPAL = `integration:${X}`
const OTHER = `${SITE}#other`
const ETH = 'ETH_0_1'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const row = (id: string): IntegrationEntry =>
  ({ id, principal: `integration:${id}`, origin: SITE, name: id, type: 'catalogue', key: 'catalogue', builtIn: false, state: 'on', declaration: undefined, widget: undefined }) as unknown as IntegrationEntry

/** A wallet over a folder whose connections file is of a version this build does not read, so it is blocked until the person sets it aside. */
function blockedWallet (): { readonly dir: string, readonly connections: Connections } {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-reset-'))
  dirs.push(dir)
  writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 99, records: [] }))
  return { dir, connections: walletOver(dir) }
}

const walletOver = (dir: string): Connections => createConnections({ dir, triage: createTriageStore({ log: () => {} }), now: () => 1_000, log: () => {} })

/** The Deletes of one run over `connections`, the installed integrations being `installed()`; the ticked ones are taken away. */
function deletes (connections: Connections, installed: IntegrationEntry[], owed: OwedPrincipals = new Map()) {
  return async (chosen: readonly string[]) => {
    const steps = integrationSteps({
      lastingAddresses: { chosen: false, blocked: () => false, principalsOf: () => [], forget: async () => 'gone', kept: () => {} },
      chosen,
      integrations: () => ({ entries: () => installed, privateSession: false, namedUnreadPrincipalsOf: () => ({ principals: [], unnamed: false }), holdsUnreadable: () => false }),
      principalsKeepingFor: () => [],
      forgetCodeFiles: async () => {},
      connections: () => connections,
      owed,
      setAsideChosen: false,
      setAside: async () => ({ ok: true }),
      choicePrincipals: () => [],
      permissionsFailed: new Set(),
      broker: () => undefined,
      spared: () => {},
      remove: async (id) => { installed.splice(0, installed.length, ...installed.filter((entry) => entry.id !== id)); return { ok: true } },
      releaseIfLast: async () => 'stays',
      holdsFiles: async () => false
    })
    return await deleteSiteData({ refusals: [], steps: [steps.walletConnections, steps.integrations, steps.removedConnections] }, SITE)
  }
}

describe('a Delete made after the person set aside the file of wallet connections the one before could not read', () => {
  it('leaves the connections and switch-offs of an integration added again since, when the second Delete does not tick it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { dir, connections } = blockedWallet()
    const installed = [row(X), row(OTHER)]
    const run = deletes(connections, installed)

    expect(await run([X])).toEqual({ ok: false, failed: [], later: [CONNECTIONS_OWED_DELETE_WORDS] })
    expect(installed.map((entry) => entry.id)).toEqual([OTHER])

    expect(connections.setAside().ok).toBe(true)
    installed.push(row(X))
    connections.connected(PRINCIPAL, [ETH], 'asked')
    connections.switchOff(PRINCIPAL, ETH, 'sign')

    expect(await run([])).toEqual({ ok: true, failed: [] })
    expect(connections.get(PRINCIPAL, ETH)).toMatchObject({ switchedOff: ['sign'] })
    expect(connections.isSwitchedOff(PRINCIPAL, ETH, 'sign')).toBe(true)

    // The wallet's own debt went with the set-aside, so a start that reads the file forgets nothing of what the person made since.
    const restarted = walletOver(dir)
    expect(restarted.get(PRINCIPAL, ETH)).toMatchObject({ switchedOff: ['sign'] })
  })
})

describe('a Delete made after the person set aside the file, when the wallet could not write what the one before owed it down', () => {
  // Forty integrations with long ids: the entry the wallet would write down for their principals is past the most its list of debts holds, so it refuses it
  // and the Delete keeps the debt for itself, in memory.
  const LONG = Array.from({ length: 40 }, (_, n) => `${SITE}#price-feed-widget-number-${String(n).padStart(2, '0')}`)
  const LONG_X = LONG[0] ?? ''
  const LONG_PRINCIPAL = `integration:${LONG_X}`

  it('leaves the connections and switch-offs of an integration added again since, in this run and after a restart', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { dir, connections } = blockedWallet()
    const installed = LONG.map(row)
    const owed: OwedPrincipals = new Map()
    const run = deletes(connections, installed, owed)

    expect(await run(LONG)).toEqual({ ok: false, failed: [], later: [CONNECTIONS_NOT_READ_WORDS] })
    expect(installed).toEqual([])
    expect(owed.get(SITE)).toHaveLength(LONG.length)

    expect(connections.setAside().ok).toBe(true)
    installed.push(row(LONG_X))
    connections.connected(LONG_PRINCIPAL, [ETH], 'asked')
    connections.switchOff(LONG_PRINCIPAL, ETH, 'sign')

    expect(await run([])).toEqual({ ok: true, failed: [] })
    expect(connections.get(LONG_PRINCIPAL, ETH)).toMatchObject({ switchedOff: ['sign'] })
    expect(connections.isSwitchedOff(LONG_PRINCIPAL, ETH, 'sign')).toBe(true)
    expect(owed.has(SITE)).toBe(false)
    expect(walletOver(dir).get(LONG_PRINCIPAL, ETH)).toMatchObject({ switchedOff: ['sign'] })
  })
})
