// The package's packet through the real install runner at a profile's first start: the question is answered as pressing Add answers it, and what is recorded is what an Add records.
import { afterEach, describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { assemblePacket } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { allowedInPrivateWindows } from '../../../../integrations/registry-model.js'
import { createTurns } from '../../../../main/integrations/turns.js'
import { createRig } from '../../../../main/integrations/tests/install-rig.js'
import type { Rig } from '../../../../main/integrations/tests/install-rig.js'
import type { NodeHosting } from '../../../../main/integrations/node-hosting.js'
import type { ListedSite } from '../../../../main/preinstalled/listed.js'
import { startPreinstalls } from '../../../../main/preinstalled/start.js'
import { BOLTZ_CODE, BOLTZ_DECLARATION_ID, BOLTZ_NODE_NAME, BOLTZ_SCRIPT_PATH, BOLTZ_SERVER, SWAP_SCRIPT_PATH } from '../../integration/declaration.js'
import { createBoltzRow } from '../../integration/boltz-row.js'
import { packet } from '../../packet.js'
import { BOLTZ_PACKET } from '../index.js'

const ORIGIN = 'https://boltz.orivon.eth'
const ROW_ID = `${ORIGIN}#${BOLTZ_DECLARATION_ID}`

/**
 * The install's test of a node, as the browser makes it: the host of the page runs with no network, and the vectors of the code go through the page's own functions. Here the page's real row
 * answers them, with a `fetch` that reaches nothing and a refusal read as `invalid`, so a vector the packet's row cannot answer offline refuses the install.
 */
const ASKED: string[] = []
const nodes: NodeHosting = {
  start: async () => {
    const row = createBoltzRow(
      { refusal: (reason) => Object.assign(new Error(reason), { code: 'invalid' }) },
      { fetch: async () => { throw new Error('the test host has no network') } }
    )
    const context: IntegrationCallContext = { depth: 1, deadlineAt: Date.now() + 30_000, signal: new AbortController().signal, use: (async () => null) as unknown as IntegrationCallContext['use'], progress: () => {}, prove: () => {} }
    return {
      ok: true,
      invokeFor: () => async (fn, args) => {
        ASKED.push(fn)
        // The host tells a refusal as `invalid` and any other failure of the page as `unavailable`.
        return await (row[fn] as (...given: unknown[]) => Promise<unknown>)(context, ...args).catch((error: Error & { code?: string }) => { throw Object.assign(new Error(error.message), { code: error.code ?? 'unavailable' }) })
      },
      end: async () => {}
    }
  }
}

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); ASKED.length = 0 })

async function firstStart (): Promise<{ made: Rig, outcomes: Awaited<ReturnType<typeof startPreinstalls>> }> {
  const built = await assemblePacket(BOLTZ_PACKET, packet, { [BOLTZ_SCRIPT_PATH]: 'console.log("boltz")', [SWAP_SCRIPT_PATH]: 'console.log("swap")' })
  const listed: ListedSite = { site: built.site, read: async () => built.files }
  const made = createRig()
  rigs.push(made)
  const outcomes = await startPreinstalls({ install: { ...made.deps, nodes }, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })
  return { made, outcomes }
}

describe('the Boltz packet at a profile\'s first start', () => {
  it('is added with no question beyond the one answered as Add answers it, as a network node under its own origin', async () => {
    const { made, outcomes } = await firstStart()
    expect(outcomes).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    // The vectors that can be tried with no network ran against the page's own functions, none skipped for the packet; the one that reads an answer's shape waits for one.
    expect(ASKED.length).toBeGreaterThan(0)
    expect(new Set(ASKED)).toEqual(new Set(['createSubmarine', 'swapStatus']))
    const rows = made.integrations.entries().filter((entry) => !entry.builtIn)
    expect(rows.map((entry) => ({ id: entry.id, type: entry.type, key: entry.key, name: entry.name }))).toEqual([{ id: ROW_ID, type: 'network-node', key: BOLTZ_CODE, name: BOLTZ_NODE_NAME }, { id: `${ORIGIN}#swap`, type: 'payment', key: 'payment', name: 'Boltz' }])
  })

  it('records the grants an Add records: the type in the record, the one server in the broker\'s ledger, nothing seeded', async () => {
    const { made } = await firstStart()
    const principal = integrationPrincipal(ORIGIN, BOLTZ_DECLARATION_ID) ?? ''
    const record = made.integrations.grants.get(principal)
    expect(record).toBeDefined()
    const grants = (record?.grants ?? []).map((grant) => ({ id: grant.id, on: grant.on, optional: grant.optional }))
    // The code is any site's to ask for, so answering the browser's payments is no grant of its own.
    expect(grants).toEqual([{ id: 'network-node', on: true, optional: false }])
    // The server is a capability kind: the broker's ledger holds it under the principal, over the one pattern the declaration names and none beyond.
    expect((await made.broker.app.grants(principal)).map(({ capability, patterns }) => ({ capability, patterns }))).toEqual([{ capability: 'https.connect', patterns: [BOLTZ_SERVER] }])
    expect(grants.every((grant) => grant.on)).toBe(true)
    expect(record?.bundleHash).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('starts off in private windows, as any added row does', async () => {
    const { made } = await firstStart()
    const row = made.integrations.entries().find((entry) => entry.id === ROW_ID)
    expect(row).toBeDefined()
    expect(allowedInPrivateWindows(row as NonNullable<typeof row>)).toBe(false)
  })
})
