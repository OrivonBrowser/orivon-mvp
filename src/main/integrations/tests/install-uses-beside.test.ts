import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { createInstallRunner } from '../install-runner.js'
import type { NodeHosting, StartedNode } from '../node-hosting.js'
import { ORIGIN, TRADE, createRig, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

/** Hosts that answer the vectors that can be tried without a network the way a correct node does: with a refusal. */
const hosts: NodeHosting = {
  start: async (): Promise<StartedNode> => ({
    ok: true,
    invokeFor: (): ConformanceInvoke => async (fn) => { throw Object.assign(new Error(fn), { code: fn === 'getLogs' ? 'limit' : 'invalid' }) },
    end: async () => {}
  })
}

const node: Integration = { type: 'network-node', id: 'node', name: 'Trade node', codes: [TRADE], entry: 'node.html' } as Integration
const payment = (uses: Array<{ code: string, why: string }> = [{ code: TRADE, why: 'To ask the node that comes with it.' }]): Integration =>
  ({ type: 'payment', id: 'pay', name: 'Trade pay', legs: ['swap:ETH>USDC'], hosting: 'page', entry: 'pay.html', uses }) as Integration
const files = { 'node.html': '<!doctype html><title>node</title>', 'pay.html': '<!doctype html><title>pay</title>', 'trade.json': tradeFile() }
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''

function install (integrations: readonly Integration[]) {
  const made = createRig({ site: { integrations, files } })
  rigs.push(made)
  return { made, run: async () => await createInstallRunner({ ...made.deps, nodes: hosts }).install({ hintedUrl: ORIGIN }) }
}

describe('an integration that uses a code its own site defines in the same install', () => {
  it('is asked about each group of the code, names the node beside it as the one that answers, and is granted what was agreed', async () => {
    const { made, run } = install([standardDeclaration(), node, payment()])
    expect(await run()).toMatchObject({ outcome: 'installed' })
    const rows = made.asked[0]?.choices ?? []
    const beside = rows.filter((choice) => choice.detail?.includes('Answered by Trade node (beside it)') === true)
    expect(beside.length).toBeGreaterThanOrEqual(2)
    expect(rows.some((choice) => choice.message.includes('a standard this browser does not describe'))).toBe(false)
    const record = made.integrations.grants.get(principalOf('pay'))
    expect(record?.uses).toEqual([{ code: TRADE, groups: ['read', 'broadcast'] }])
  })

  it('names no provider when no node of the install answers the code', async () => {
    const { made, run } = install([standardDeclaration(), payment()])
    expect(await run()).toMatchObject({ outcome: 'installed' })
    const rows = made.asked[0]?.choices ?? []
    expect(rows.some((choice) => choice.detail?.includes('No provider yet') === true)).toBe(true)
    expect(rows.some((choice) => choice.detail?.includes('(beside it)') === true)).toBe(false)
  })

  it('is refused when it uses a code that neither the browser nor its site defines', async () => {
    const { made, run } = install([payment([{ code: 'NOBODY_0_1@trade.example', why: 'To ask a node nobody ships.' }])])
    expect((await run()).outcome).toBe('refused')
    expect(made.asked).toHaveLength(0)
  })
})
