import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { addWidget } from '../../../integrations/registry-edit.js'
import { appRootDirectoryName } from '../../../loader/index.js'
import { removeIntegration } from '../remove-integration.js'
import type { RemoveDeps } from '../remove-integration.js'
import { ORIGIN, TRADE, createRig, scoreDeclaration, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { builtIn } from './support.js'

const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const SEARCH = `${ORIGIN}#search`
const TRADE_ID = `${ORIGIN}#trade`
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const bundleDirectory = (made: Rig): string => join(made.userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN))

const depsOf = (made: Rig, endHost: RemoveDeps['endHost'] = async () => {}): RemoveDeps =>
  ({ integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: made.use, endHost })

async function installed (...kinds: ('search' | 'trade' | 'score')[]): Promise<Rig> {
  const file = tradeFile()
  const declarations = { search: searchDeclaration({ uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }] }), trade: standardDeclaration(file), score: scoreDeclaration() }
  const made = rig({ site: { integrations: kinds.map((kind) => declarations[kind]), files: kinds.includes('trade') ? { 'trade.json': file } : {} } })
  const result = await made.runner.install({ hintedUrl: ORIGIN })
  expect(result.outcome).toBe('installed')
  return made
}

describe('removing an installed integration', () => {
  it('clears its rows, its record and its code grants, and leaves its site\'s own grants', async () => {
    const made = await installed('search')
    made.use.grant(ORIGIN, made.use.plan(ORIGIN, ['ETH_NET_0_1_READONLY']), { decision: 'remembered', groups: [{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }] })
    expect(made.ledger.has(principalOf('search'), 'ETH_NET_0_1_READONLY', 'read')).toBe(true)
    expect(await removeIntegration(depsOf(made), SEARCH)).toEqual({ ok: true, bundleReleased: true })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.get(principalOf('search'))).toBeUndefined()
    expect(made.ledger.granted(principalOf('search'))).toEqual([])
    expect(made.ledger.has(ORIGIN, 'ETH_NET_0_1_READONLY', 'read')).toBe(true)
  })

  it('hands nothing to a reinstall: the question is asked again and the grants start from what is answered', async () => {
    const made = await installed('search')
    await removeIntegration(depsOf(made), SEARCH)
    made.script.on = (spec) => spec.choices?.filter((choice) => choice.fixed === true).map((choice) => choice.id) ?? []
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(made.asked).toHaveLength(2)
  })

  it('ends the host first, and touches nothing until it is gone', async () => {
    const made = await installed('search')
    const seen: string[] = []
    const endHost = vi.fn(async () => {
      seen.push(`rows ${String(made.integrations.entries().filter((entry) => !entry.builtIn).length)}`)
      seen.push(`record ${String(made.integrations.grants.get(principalOf('search')) !== undefined)}`)
      seen.push(`grants ${String(made.ledger.granted(principalOf('search')).length)}`)
      await new Promise((resolve) => setTimeout(resolve, 10))
      seen.push(`record after wait ${String(made.integrations.grants.get(principalOf('search')) !== undefined)}`)
    })
    await removeIntegration(depsOf(made, endHost), SEARCH)
    expect(endHost).toHaveBeenCalledWith(principalOf('search'))
    expect(seen).toEqual(['rows 1', 'record true', 'grants 1', 'record after wait true'])
  })

  it('keeps everything when the host does not stop', async () => {
    const made = await installed('search')
    const result = await removeIntegration(depsOf(made, async () => { throw new Error('still running') }), SEARCH)
    expect(result).toEqual({ ok: false, reason: 'host-running' })
    expect(made.integrations.entries().some((entry) => entry.id === SEARCH)).toBe(true)
    expect(made.integrations.grants.get(principalOf('search'))).toBeDefined()
    expect(made.ledger.granted(principalOf('search'))).not.toEqual([])
  })

  it('takes every principal\'s grants on a removed standard, so a redefinition meets none', async () => {
    const made = await installed('trade')
    made.use.grant('https://s.example', made.use.plan('https://s.example', [TRADE]), { decision: 'remembered', groups: [{ code: TRADE, groups: ['read'] }] })
    made.use.grant(ORIGIN, made.use.plan(ORIGIN, [TRADE]), { decision: 'remembered', groups: [{ code: TRADE, groups: ['read'] }] })
    expect(made.ledger.has('https://s.example', TRADE, 'read')).toBe(true)
    expect((await removeIntegration(depsOf(made), TRADE_ID)).ok).toBe(true)
    expect(made.ledger.has('https://s.example', TRADE, 'read')).toBe(false)
    expect(made.ledger.has(ORIGIN, TRADE, 'read')).toBe(false)
    expect(made.registry.view.lookup(TRADE)).toBeNull()
  })

  it('answers with a result, not an exception, when the files cannot be removed', async () => {
    const made = await installed('search')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bundles = { ...made.bundles, release: async () => { throw new Error('EBUSY') } } as RemoveDeps['bundles']
    const result = await removeIntegration({ ...depsOf(made), bundles }, SEARCH)
    warn.mockRestore()
    expect(result).toEqual({ ok: true, bundleReleased: false })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('refuses an integration that is not installed', async () => {
    const made = await installed('search')
    expect(await removeIntegration(depsOf(made), `${ORIGIN}#nothing`)).toEqual({ ok: false, reason: 'unknown' })
  })
})

describe('the standard an integration defined', () => {
  it('goes from the live registry with its integration', async () => {
    const made = await installed('trade')
    expect(made.registry.view.lookup(TRADE)).not.toBeNull()
    await removeIntegration(depsOf(made), TRADE_ID)
    expect(made.registry.view.lookup(TRADE)).toBeNull()
  })

  it('does not take away a code of Orivon\'s own', async () => {
    const made = await installed('search')
    await removeIntegration(depsOf(made), SEARCH)
    expect(made.registry.view.lookup('ETH_NET_0_1_READONLY')).not.toBeNull()
  })
})

describe('the site\'s files held for its integrations', () => {
  it('stay while another integration of the site remains, and go with the last', async () => {
    const made = await installed('search', 'trade')
    expect(existsSync(join(bundleDirectory(made), 'pin.json'))).toBe(true)
    expect(await removeIntegration(depsOf(made), TRADE_ID)).toEqual({ ok: true, bundleReleased: false })
    expect(existsSync(join(bundleDirectory(made), 'pin.json'))).toBe(true)
    expect(await removeIntegration(depsOf(made), SEARCH)).toEqual({ ok: true, bundleReleased: true })
    expect(existsSync(bundleDirectory(made))).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBeUndefined()
  })
})

describe('a widget', () => {
  it('is removed with its row alone: it holds no grant and no files of its own', async () => {
    const made = await installed('search')
    const widget = { id: 'weather', name: 'Weather', entry: 'weather.html' }
    expect(made.integrations.change((rows) => addWidget(rows, { origin: ORIGIN, widget, installedAt: 5 })).ok).toBe(true)
    const kept = existsSync(bundleDirectory(made))
    const endHost = vi.fn(async () => {})
    expect(await removeIntegration(depsOf(made, endHost), `${ORIGIN}#widget:weather`)).toEqual({ ok: true, bundleReleased: false })
    expect(endHost).not.toHaveBeenCalled()
    expect(made.integrations.entries().some((entry) => entry.widget !== undefined)).toBe(false)
    expect(made.integrations.entries().some((entry) => entry.id === SEARCH)).toBe(true)
    expect(existsSync(bundleDirectory(made))).toBe(kept)
  })
})

describe('a built-in', () => {
  it('survives every way of removing it', async () => {
    const made = await installed('search')
    made.integrations.seedBuiltIns([builtIn('helios', 'web3-score', 'web3-score')])
    const before = made.integrations.entries().filter((entry) => entry.builtIn)
    expect(before).toHaveLength(1)
    expect(await removeIntegration(depsOf(made), 'builtin:helios')).toEqual({ ok: false, reason: 'built-in' })
    expect(made.integrations.uninstall('builtin:helios')).toEqual({ ok: false, reason: 'built-in' })
    expect(made.integrations.change((rows) => ({ ok: true, entries: rows.filter((entry) => !entry.builtIn) }))).toEqual({ ok: false, reason: 'built-in' })
    await removeIntegration(depsOf(made), SEARCH)
    expect(made.integrations.entries().filter((entry) => entry.builtIn)).toEqual(before)
  })
})

describe('a private window', () => {
  it('removes nothing', async () => {
    const made = rig({ privateSession: true })
    expect(await removeIntegration(depsOf(made), SEARCH)).toEqual({ ok: false, reason: 'private-session' })
  })
})
