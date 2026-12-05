// What forgetting a site does to the integrations it offered to run on the fly: its choices, hosts, grants and visits go, and a store that wrote its forget down is waited for.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { holdsPrincipal } from '../held-principal.js'
import { createIntegrationsService } from '../integrations-service.js'
import { ForgetOwed } from '../choices-owed.js'
import { createOnTheFlyChoices } from '../on-the-fly-choices.js'
import type { OnTheFlyChoices } from '../on-the-fly-choices.js'
import { OTHER_ORIGIN, ORIGIN, profile } from './support.js'
import { NODE, PRICE, SITE, chosen, none, rig } from './on-the-fly.test-helpers.js'

describe('forgetting', () => {
  it('forget takes a site\'s choices, ends its hosts and waits for them', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    await r.otf.forget(ORIGIN)
    expect(r.choices.ofSite(ORIGIN)).toEqual([])
    expect(r.calls).toContain(`end ${NODE}`)
    expect(r.calls).toContain(`forget ${NODE}`)
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
  })

  describe('when the store wrote its forget down and another part failed', () => {
    const owedForget = (): OnTheFlyChoices => ({ ...createOnTheFlyChoices(null), forget: () => { throw new ForgetOwed('written down') }, forgetAll: () => { throw new ForgetOwed('written down') } })
    const broken = (): never => { throw new Error('the broker is gone') }

    it('reports the failure that was not written down ahead of the one that was, so a clear is not told written down for grants it did not take back', async () => {
      const r = rig({ choices: owedForget(), forgetGrants: broken })
      await chosen(r)
      await expect(r.otf.forget(ORIGIN)).rejects.toThrow('the broker is gone')
      await expect(r.otf.forgetAll()).rejects.toThrow('the broker is gone')
    })

    it('still reports it as written down when nothing else failed', async () => {
      const r = rig({ choices: owedForget() })
      await chosen(r)
      await expect(r.otf.forget(ORIGIN)).rejects.toMatchObject({ owed: true })
      await expect(r.otf.forgetAll()).rejects.toMatchObject({ owed: true })
    })
  })

  it('forget takes back the grants of a chosen integration that never ran, and leaves an installed one\'s alone', async () => {
    const r = rig()
    await chosen(r)
    r.site.installed.add(NODE)
    await r.otf.forget(ORIGIN)
    expect(r.calls.filter((call) => call.startsWith('forget'))).toEqual([])
    r.site.installed.delete(NODE)
    await chosen(r)
    await r.otf.forget(ORIGIN)
    expect(r.calls.filter((call) => call.startsWith('forget'))).toEqual([`forget ${NODE}`])
  })

  it('forget leaves the grants of a chosen integration that a record this build cannot read holds, and the site no longer runs it', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[{ "principal": "${NODE}", "origin": "${ORIGIN}", "declarationId": "price", "type": "teleport", "big": 12345678901234567890 }]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    let held = false
    const r = rig({ isInstalled: (principal) => held && holdsPrincipal(service, principal) })
    await chosen(r)
    held = true
    expect(r.otf.providersFor('BTC_PRICE_0_1', SITE, none)).toEqual([])
    expect(r.otf.providersFor('BTC_PRICE_0_1', NODE, none)).toEqual([])
    await r.otf.forget(ORIGIN)
    expect(r.calls.filter((call) => call.startsWith('forget'))).toEqual([])
  })

  describe('when the file of the choices is left as it is', () => {
    /** The store as it answers then: it knows no choice, and refuses a forget. */
    function stuck (): { readonly choices: OnTheFlyChoices, readonly block: () => void } {
      const real = createOnTheFlyChoices(null)
      let blocked = false
      const refuse = (): never => { throw new Error('the file is left as it is') }
      return {
        block: () => { blocked = true },
        choices: {
          ...real,
          ofSite: (origin) => blocked ? [] : real.ofSite(origin),
          sites: () => blocked ? [] : real.sites(),
          forget: (origin, declarationId) => { if (blocked) refuse(); real.forget(origin, declarationId) },
          forgetAll: () => { if (blocked) refuse(); real.forgetAll() }
        }
      }
    }

    it('forget still ends the hosts that run and takes back their grants, and reports the forget of the choices unfinished', async () => {
      const { choices, block } = stuck()
      const r = rig({ choices })
      await chosen(r)
      await r.otf.prepare(NODE)
      block()
      await expect(r.otf.forget(ORIGIN)).rejects.toThrow('left as it is')
      expect(r.calls).toContain(`end ${NODE}`)
      expect(r.calls).toContain(`forget ${NODE}`)
    })

    it('forgetAll ends the hosts that run, takes back their grants, and reports the forget unfinished', async () => {
      const { choices, block } = stuck()
      const r = rig({ choices })
      await chosen(r)
      await r.otf.prepare(NODE)
      block()
      await expect(r.otf.forgetAll()).rejects.toThrow('left as it is')
      expect(r.calls).toContain(`end ${NODE}`)
      expect(r.calls).toContain(`forget ${NODE}`)
    })
  })

  it('forget and forgetAll leave the choice of an integration that a record this build cannot read holds, as they leave its grants, and take the others', async () => {
    const kept = new Set<string>([NODE])
    const r = rig({ isKept: (principal) => kept.has(principal), isKeptByName: (principal) => kept.has(principal) })
    const other = integrationPrincipal(ORIGIN, 'price2') ?? ''
    r.site.integrations = [PRICE, { ...PRICE, id: 'price2' }]
    for (const offer of await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')) r.otf.choose(ORIGIN, offer)
    r.site.installed.add(NODE)
    await r.otf.forget(ORIGIN)
    expect(r.choices.ofSite(ORIGIN).map((choice) => choice.declarationId)).toEqual(['price'])
    expect(r.calls.filter((call) => call.startsWith('forget'))).toEqual([`forget ${other}`])
    await r.otf.forgetAll()
    expect(r.choices.ofSite(ORIGIN).map((choice) => choice.declarationId)).toEqual(['price'])
    kept.clear()
    r.site.installed.delete(NODE)
    await r.otf.forgetAll()
    expect(r.choices.ofSite(ORIGIN)).toEqual([])
  })

  it.each(['forget', 'forgetAll'] as const)('%s leaves what a record holds when the caller says only that a record holds it, since which record cannot be told', async (which) => {
    const r = rig({ isKept: () => true })
    await chosen(r)
    r.site.installed.add(NODE)
    await (which === 'forget' ? r.otf.forget(ORIGIN) : r.otf.forgetAll())
    expect(r.choices.ofSite(ORIGIN).map((choice) => choice.declarationId)).toEqual(['price'])
    expect(r.calls).not.toContain(`forget ${NODE}`)
  })

  it.each(['forget', 'forgetAll'] as const)('%s takes the choice and the grants of an integration that only a record naming no site holds: it keeps the integration from running, and is no site\'s to wait on', async (which) => {
    const r = rig({ isKept: () => true, isKeptByName: () => false })
    await chosen(r)
    r.site.installed.add(NODE)
    await (which === 'forget' ? r.otf.forget(ORIGIN) : r.otf.forgetAll())
    expect(r.choices.ofSite(ORIGIN)).toEqual([])
    expect(r.calls).toContain(`forget ${NODE}`)
  })

  it('forgetAll takes every site\'s choices and endAll keeps them', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    await r.otf.endAll()
    expect(r.calls).toContain(`end ${NODE}`)
    expect(r.choices.ofSite(ORIGIN)).toHaveLength(1)
    r.choices.put({ origin: OTHER_ORIGIN, declarationId: 'x', declarationHash: 'a'.repeat(64), name: 'x', codes: ['BTC_PRICE_0_1'] })
    await r.otf.forgetAll()
    expect(r.choices.sites()).toEqual([])
  })

  it('a failure to end a host is reported, after the others were tried', async () => {
    let first = true
    const r = rig({ endHost: async () => { if (first) { first = false; throw new Error('did not exit') } } })
    r.site.integrations = [PRICE, { ...PRICE, id: 'price2' }]
    const offers = await r.otf.offersFor(ORIGIN, 'BTC_PRICE_0_1')
    for (const offer of offers) r.otf.choose(ORIGIN, offer)
    await r.otf.prepare(NODE)
    await r.otf.prepare(integrationPrincipal(ORIGIN, 'price2') ?? '')
    await expect(r.otf.forget(ORIGIN)).rejects.toThrow('did not exit')
    expect(r.choices.ofSite(ORIGIN)).toEqual([])
  })

  it('an integration that is installed after its choice leaves the choice and ends the host', async () => {
    const r = rig()
    await chosen(r)
    await r.otf.prepare(NODE)
    r.site.installed.add(NODE)
    await r.otf.reconcile()
    expect(r.choices.get(ORIGIN, 'price')).toBeUndefined()
    expect(r.otf.hostSpecOf(NODE)).toBeNull()
    expect(r.calls).toContain(`end ${NODE}`)
  })

  it('an integration installed while its host is not running still loses the Account use its site gave it', async () => {
    const dropped: string[] = []
    const r = rig({ accountUseOf: () => [NODE, 'integration:other.example#x' as never], dropAccountUse: (principal) => { dropped.push(principal) } })
    r.site.installed.add(NODE)
    await r.otf.reconcile()
    expect(dropped).toEqual([NODE])
  })
})
