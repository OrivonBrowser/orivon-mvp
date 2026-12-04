import { afterEach, describe, expect, it } from 'vitest'
import { removeIntegration } from '../remove-integration.js'
import { restoreInstalledStandards } from '../restore-standards.js'
import { ORIGIN, TRADE, createRig, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { createLiveRegistry } from '../../standards/live-registry.js'

const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

async function installedTrade (): Promise<Rig> {
  const file = tradeFile()
  const made = rig({ site: { integrations: [standardDeclaration(file), searchDeclaration()], files: { 'trade.json': file } } })
  expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
  return made
}

describe('the standards put back at start', () => {
  it('are read again from the site\'s bundle into a registry that holds the official modules only', async () => {
    const made = await installedTrade()
    const fresh = createLiveRegistry()
    expect(fresh.view.lookup(TRADE)).toBeNull()
    expect(await restoreInstalledStandards({ integrations: made.integrations, bundles: made.bundles, registry: fresh })).toEqual([`${ORIGIN}#trade`])
    expect(fresh.view.lookup(TRADE)?.code).toBe(TRADE)
  })

  it('leave out a standard whose file is gone, and say so', async () => {
    const made = await installedTrade()
    await made.bundles.release(ORIGIN)
    const logged: string[] = []
    const fresh = createLiveRegistry()
    expect(await restoreInstalledStandards({ integrations: made.integrations, bundles: made.bundles, registry: fresh, log: (message) => logged.push(message) })).toEqual([])
    expect(fresh.view.lookup(TRADE)).toBeNull()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(`${ORIGIN}#trade`)
  })

  it('include a standard that is switched off, as an install defines it whatever the switch says', async () => {
    const made = await installedTrade()
    made.integrations.change((rows) => ({ ok: true, entries: rows.map((row) => row.id === `${ORIGIN}#trade` ? { ...row, state: 'off' as const } : row) }))
    expect(made.registry.view.lookup(TRADE)).not.toBeNull()
    const fresh = createLiveRegistry()
    expect(await restoreInstalledStandards({ integrations: made.integrations, bundles: made.bundles, registry: fresh })).toEqual([`${ORIGIN}#trade`])
    expect(fresh.view.lookup(TRADE)?.code).toBe(TRADE)
  })

  it('put nothing back for a standard that was removed', async () => {
    const made = await installedTrade()
    await removeIntegration({ integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: made.use, broker: made.broker, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const }, `${ORIGIN}#trade`)
    expect(await restoreInstalledStandards({ integrations: made.integrations, bundles: made.bundles, registry: createLiveRegistry() })).toEqual([])
  })

  it('put nothing back for a standard Orivon turned off, and say why, until the turning off is lifted', async () => {
    const made = await installedTrade()
    const reason = 'It answered with a fake price.'
    let turnedOff: string | undefined = reason
    const integrations = { entries: () => made.integrations.entries(), revocationOf: () => turnedOff }
    const logged: string[] = []
    const first = createLiveRegistry()
    expect(await restoreInstalledStandards({ integrations, bundles: made.bundles, registry: first, log: (message) => logged.push(message) })).toEqual([])
    expect(first.view.lookup(TRADE)).toBeNull()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(reason)
    turnedOff = undefined
    const second = createLiveRegistry()
    expect(await restoreInstalledStandards({ integrations, bundles: made.bundles, registry: second })).toEqual([`${ORIGIN}#trade`])
    expect(second.view.lookup(TRADE)?.code).toBe(TRADE)
  })
})
