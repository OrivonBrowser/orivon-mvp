import { describe, expect, it } from 'vitest'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { redefinedGroups } from '../../../standards/module-diff.js'
import { canonicalJson } from '../../../standards/canonical-json.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createLiveRegistry, moduleHash } from '../live-registry.js'

const CODE = 'TRADE_0_1@bisq.eth'
const installer = { official: false, host: 'https://bisq.eth' }
const SITE = 'https://shop.example'

const trade = (change: (module: Record<string, any>) => void = () => {}): StandardModule => {
  const module = moduleJson()
  module.code = CODE
  module.functions.cancelTransaction = { group: 'broadcast', args: [{ name: 'txid', type: { kind: 'string', maxLength: 64 } }], result: { kind: 'boolean' }, deadlineMs: 1000, effect: 'network' }
  change(module)
  return module as StandardModule
}

/** Moves the function that broadcasts into the group a person may already have granted. */
const movesIntoRead = (module: Record<string, any>): void => { module.functions.cancelTransaction.group = 'read' }

describe('a code the registry already holds', () => {
  it('is refused another definition unless the person accepted the change', () => {
    const live = createLiveRegistry()
    expect(live.install(trade(), installer).ok).toBe(true)
    const refused = live.install(trade(movesIntoRead), installer)
    expect(refused).toEqual({ ok: false, errors: [expect.stringContaining('a changed definition needs a new MINOR or MAJOR code')] })
    expect(moduleHash(live.view.lookup(CODE) as StandardModule)).toBe(moduleHash(trade()))
  })

  it('takes the same definition again, whatever order its keys are in', () => {
    const live = createLiveRegistry()
    expect(live.install(trade(), installer)).toMatchObject({ ok: true, redefined: [] })
    const reordered = JSON.parse(canonicalJson(trade())) as StandardModule
    expect(live.install(reordered, installer)).toMatchObject({ ok: true, redefined: [] })
  })

  it('takes a changed definition when the person accepted it, and names the groups that now mean something else', () => {
    const live = createLiveRegistry()
    live.install(trade(), installer)
    const result = live.install(trade(movesIntoRead), installer, { replace: true })
    expect(result).toMatchObject({ ok: true, redefined: ['read', 'broadcast'] })
    expect(live.view.lookup(CODE)?.functions['cancelTransaction']?.group).toBe('read')
  })

  it('does not call a group redefined for a group it only gains', () => {
    const live = createLiveRegistry()
    live.install(trade(), installer)
    const result = live.install(trade((module) => {
      module.groups.extra = { words: 'Look at fees', risk: 1, section: 'read', learns: 'nothing', privacy: 'nothing' }
      module.functions.feeEstimate = { group: 'extra', args: [], result: { kind: 'integer', min: 0, max: 1000 }, deadlineMs: 1000, effect: 'network' }
    }), installer, { replace: true })
    expect(result).toMatchObject({ ok: true, redefined: [] })
  })

  it('still refuses an official code and a code its installer may not define, with or without the flag', () => {
    const live = createLiveRegistry()
    expect(live.install({ ...moduleJson(), code: 'ETH_NET_0_1' } as StandardModule, installer, { replace: true }).ok).toBe(false)
    expect(live.install(trade(), { official: false, host: 'https://evil.eth' }, { replace: true }).ok).toBe(false)
  })

  it('leaves the old grant meaning what it did: no call the person never allowed answers under it', () => {
    const live = createLiveRegistry()
    live.install(trade(), installer)
    const ledger = new CodeGrantLedger({ now: () => 1 })
    const use = createUseCapability({ ledger, standards: live.view, now: () => 1, canonical: (origin) => origin })
    use.grant(SITE, use.plan(SITE, [CODE]), { decision: 'remembered', groups: [{ code: CODE, groups: ['read'] }] })
    expect(live.install(trade(movesIntoRead), installer).ok).toBe(false)
    expect(() => use.authorize(SITE, CODE, 'cancelTransaction', ['ab'])).toThrow(expect.objectContaining({ code: 'denied' }))
    expect(() => use.authorize(SITE, CODE, 'getBlockHeight', [])).not.toThrow()
  })
})

describe('redefinedGroups', () => {
  const before = trade()
  const changed = (change: (module: Record<string, any>) => void): readonly string[] => redefinedGroups(before, trade(change))

  it('is empty for the same module', () => {
    expect(changed(() => {})).toEqual([])
  })

  it.each([
    ['its risk', (m: Record<string, any>) => { m.groups.read.risk = 1 }, ['read']],
    ['its risk, in another group', (m: Record<string, any>) => { m.groups.broadcast.risk = 9 }, ['broadcast']],
    ['its words', (m: Record<string, any>) => { m.groups.read.words = 'Look at everything' }, ['read']],
    ['the effect of one of its functions', (m: Record<string, any>) => { m.functions.getBlockHeight.effect = 'account' }, ['read']],
    ['the arguments of one of its functions', (m: Record<string, any>) => { m.functions.getUTXOs.args = [] }, ['read']],
    ['the decoder of the module', (m: Record<string, any>) => { m.decoder = { kind: 'builtin', id: 'bitcoin-transaction' } }, ['read', 'broadcast']]
  ])('names a group whose %s changed', (_what, change, groups) => {
    expect(changed(change)).toEqual(groups)
  })

  it('names a group the new definition no longer has', () => {
    const after = trade((m) => { delete m.groups.broadcast; delete m.functions.broadcastTransaction; delete m.functions.cancelTransaction })
    expect(redefinedGroups(before, after)).toEqual(['broadcast'])
  })
})
