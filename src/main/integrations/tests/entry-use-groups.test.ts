// The person turns one group of a code on or off in an integration's entry. The record of what they accepted changes, the broker is told
// of that group alone, and everything else they set (a budget and today's use, a provider named for one code, the integration's own optional
// rows, what a site was given) is as it was. Refused, or failing half way, it changes neither the record nor the broker.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createIntegrationsService } from '../integrations-service.js'
import { entryCommands } from '../entry-commands.js'
import { AGENT, AGENT_ID, CHAIN, KEYS, SITE, TOKENS, answer, assistantRig } from './use-groups-rig.js'
import type { Rig } from './use-groups-rig.js'

const held = (rig: Rig, code: string): string[] => [...(rig.record()?.uses.find((use) => use.code === code)?.groups ?? [])]
const broker = (rig: Rig, code = TOKENS): readonly string[] => rig.use.handleForPrincipal(AGENT, code, { provided: true })?.functions ?? []

describe('turning a group on', () => {
  it('adds it to the record and to what the broker holds, and the integration has its functions on the next call', () => {
    const rig = assistantRig(['spend'])
    expect(broker(rig)).not.toContain('publish')
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: true })
    expect(held(rig, TOKENS)).toEqual(['spend', 'publish'])
    expect(broker(rig)).toContain('publish')
    rig.use.authorizePrincipal(AGENT, TOKENS, 'publish', []).release()
  })

  it('keeps it in the file the record is read from after a restart', () => {
    const rig = assistantRig(['spend'])
    rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)
    const stored = JSON.parse(readFileSync(join(rig.userData, 'integrations', 'grants.json'), 'utf8')) as { grants: Array<{ uses: unknown }> }
    expect(stored.grants[0]?.uses).toContainEqual({ code: TOKENS, groups: ['spend', 'publish'] })
    expect(createIntegrationsService({ userData: rig.userData, privateSession: false, log: () => {} }).grants.get(AGENT)?.uses).toContainEqual({ code: TOKENS, groups: ['spend', 'publish'] })
  })

  it('starts a code the integration holds nothing of with that one group', () => {
    const rig = assistantRig([])
    expect(held(rig, TOKENS)).toEqual([])
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', true)).toEqual({ ok: true })
    expect(held(rig, TOKENS)).toEqual(['spend'])
    expect(broker(rig)).toContain('respond')
    expect(broker(rig)).not.toContain('publish')
  })

  it('marks the broker\'s row as the install question marks it, and leaves the other group\'s row as it was', () => {
    const rig = assistantRig(['spend'])
    const spend = rig.ledger.get(AGENT, TOKENS, 'spend')
    rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)
    expect(rig.ledger.get(AGENT, TOKENS, 'publish')).toMatchObject({ duration: 'remembered', askedAtInstall: true })
    expect(rig.ledger.get(AGENT, TOKENS, 'spend')).toBe(spend)
  })

  it('writes the groups of a code in the module\'s own order, whichever the person turned on first', () => {
    const rig = assistantRig(['publish'])
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', true)).toEqual({ ok: true })
    expect(held(rig, TOKENS)).toEqual(['spend', 'publish'])
  })

  it('is answered without a write when the group is already on', () => {
    const rig = assistantRig(['spend', 'publish'])
    const put = vi.spyOn(rig.service.grants, 'put')
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: true })
    expect(put).not.toHaveBeenCalled()
  })
})

describe('turning a group off', () => {
  it('takes it from the record and from the broker, and the next call on it is denied', () => {
    const rig = assistantRig(['spend', 'publish'])
    rig.use.authorizePrincipal(AGENT, TOKENS, 'publish', []).release()
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', false)).toEqual({ ok: true })
    expect(held(rig, TOKENS)).toEqual(['spend'])
    expect(() => rig.use.authorizePrincipal(AGENT, TOKENS, 'publish', [])).toThrow(expect.objectContaining({ code: 'denied' }))
    expect(broker(rig)).not.toContain('publish')
  })

  it('withdraws a call that is running on the group, in a session already open', () => {
    const rig = assistantRig(['spend', 'publish'])
    const running = rig.use.authorizePrincipal(AGENT, TOKENS, 'publish', [])
    rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', false)
    expect(running.stillGranted()).toBe(false)
    expect(running.signal.aborted).toBe(true)
    running.release()
  })

  it('keeps a code whose last group goes, with no group, so the record tells a code switched off from one never granted', () => {
    const rig = assistantRig(['spend'])
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', false)).toEqual({ ok: true })
    expect(rig.record()?.uses).toContainEqual({ code: TOKENS, groups: [] })
    expect(rig.record()?.uses.map((use) => use.code).sort()).toEqual([TOKENS, CHAIN].sort())
    expect(() => rig.use.authorizePrincipal(AGENT, TOKENS, 'spend', [])).toThrow(expect.objectContaining({ code: 'denied' }))
  })

  it('turns a code that was switched fully off back on with the one group the person chooses', () => {
    const rig = assistantRig(['spend'])
    rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', false)
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: true })
    expect(held(rig, TOKENS)).toEqual(['publish'])
  })

  it('is answered without a write when the group is already off', () => {
    const rig = assistantRig(['spend'])
    const put = vi.spyOn(rig.service.grants, 'put')
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', false)).toEqual({ ok: true })
    expect(put).not.toHaveBeenCalled()
  })
})

describe('what else the person set is as it was', () => {
  /** What is read back of the integration, apart from the one group: the record's other members and what the broker holds. */
  function rest (rig: Rig): unknown {
    const { uses, ...others } = rig.record() as NonNullable<ReturnType<Rig['record']>>
    return { others, chain: uses.find((use) => use.code === CHAIN), holdings: rig.use.budgets.holdings(AGENT), chainFunctions: broker(rig, CHAIN) }
  }

  it.each([true, false])('keeps the daily budget and the use of today of the other group, the provider named for a code and the integration\'s own rows, when a group is turned %s', (on) => {
    const rig = assistantRig(on ? ['spend'] : ['spend', 'publish'])
    const before = rest(rig)
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', on)).toEqual({ ok: true })
    expect(rest(rig)).toEqual(before)
    expect(rig.use.budgets.holdings(AGENT)).toEqual([{ code: TOKENS, group: 'spend', unit: 'tokens', budget: 5000, used: 1200, refused: 0 }])
    expect(rig.record()?.providerOverrides).toEqual({ [CHAIN]: 'builtin:chain' })
  })

  it('keeps what a site was given of the same code, and the other integration of the site', () => {
    const rig = assistantRig(['spend', 'publish'])
    rig.use.grant(SITE, rig.use.plan(SITE, [TOKENS]), answer(TOKENS, ['publish', 'spend'], { spend: 700 }))
    rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', false)
    expect(rig.use.granted(SITE).map((row) => `${row.code}.${row.group}:${String(row.dailyBudget)}`).sort()).toEqual([`${TOKENS}.publish:undefined`, `${TOKENS}.spend:700`])
  })

  it('keeps the use of today of a group that is turned off and on again, though its budget goes back to the browser\'s', () => {
    const rig = assistantRig(['spend'])
    rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', false)
    rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', true)
    expect(rig.use.budgets.holdings(AGENT)).toMatchObject([{ code: TOKENS, group: 'spend', used: 1200 }])
  })
})

describe('what is refused, with nothing changed', () => {
  const REFUSED = { ok: false, reason: 'invalid-request' }

  function unchanged (rig: Rig, run: () => unknown, expected: unknown = REFUSED): void {
    const record = rig.record()
    const functions = broker(rig)
    expect(run()).toEqual(expected)
    expect(rig.record()).toEqual(record)
    expect(broker(rig)).toEqual(functions)
  }

  it.each([
    ['a group only the browser uses', TOKENS, 'inside', true],
    ['a group of a code the integration cannot do without', CHAIN, 'broadcast', false],
    ['the same group, turned on', CHAIN, 'broadcast', true],
    ['a group the code does not define', TOKENS, 'nothing', true],
    ['a code the integration does not use', 'IPFS_0_2', 'publish', true]
  ])('refuses %s', (_name, code, group, on) => {
    const rig = assistantRig(['spend'])
    unchanged(rig, () => rig.commands.setUseGroup(AGENT_ID, code, group, on))
  })

  it('refuses a group that reaches an Account for a node, because the install would not offer it, and still lets one that was granted go', () => {
    const rig = assistantRig(['spend'])
    unchanged(rig, () => rig.commands.setUseGroup(AGENT_ID, KEYS, 'sign', true))
    expect(held(rig, KEYS)).toEqual([])
    rig.service.grants.put({ ...(rig.record() as NonNullable<ReturnType<Rig['record']>>), uses: [...(rig.record()?.uses ?? []), { code: KEYS, groups: ['sign'] }] })
    expect(rig.commands.setUseGroup(AGENT_ID, KEYS, 'sign', false)).toEqual({ ok: true })
    expect(held(rig, KEYS)).toEqual([])
  })

  it('refuses an integration that is not there, a built-in, which has no record, and a row Orivon turned off', () => {
    const rig = assistantRig(['spend'])
    unchanged(rig, () => rig.commands.setUseGroup('https://nobody.example#x', TOKENS, 'publish', true), { ok: false, reason: 'unknown-entry' })
    unchanged(rig, () => rig.commands.setUseGroup('builtin:chain', TOKENS, 'publish', true), { ok: false, reason: 'unknown-entry' })
    const off = assistantRig(['spend'], { revocationOf: () => 'It sent keys away.' })
    unchanged(off, () => off.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true))
    expect(off.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', false)).toEqual({ ok: true })
  })

  it('is unavailable in a build that cannot read the standards', () => {
    const rig = assistantRig(['spend'])
    const { useGroups: _gone, ...facts } = rig.facts
    expect(entryCommands(rig.service, facts, () => {}).setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: false, reason: 'unavailable' })
    expect(entryCommands(rig.service, undefined, () => {}).setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('is refused in a private window, where the record is never written and the broker is the profile\'s', () => {
    const rig = assistantRig(['spend'])
    const privateService = createIntegrationsService({ userData: rig.userData, privateSession: true, log: () => {} })
    const commands = entryCommands(privateService, rig.facts, () => {})
    unchanged(rig, () => commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true), { ok: false, reason: 'private-session' })
  })

  it('is refused while the file of records cannot be used, and says so for a report', () => {
    const rig = assistantRig(['spend'])
    mkdirSync(join(rig.userData, 'integrations'), { recursive: true })
    writeFileSync(join(rig.userData, 'integrations', 'grants.json'), JSON.stringify({ version: 2, grants: [{ principal: 'integration:https://newer.example#thing', future: true }] }))
    const blocked = createIntegrationsService({ userData: rig.userData, privateSession: false, log: () => {} })
    blocked.seedBuiltIns([])
    expect(blocked.grants.blocked).toBe(true)
    expect(entryCommands(blocked, rig.facts, () => {}).setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(broker(rig)).not.toContain('publish')
  })
})

describe('all or nothing', () => {
  it('leaves the broker as it was when the record cannot be kept', () => {
    const rig = assistantRig(['spend'])
    vi.spyOn(rig.service.grants, 'put').mockImplementation(() => { throw new Error('the disk is full') })
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: false, reason: 'not-saved' })
    expect(broker(rig)).not.toContain('publish')
    expect(held(rig, TOKENS)).toEqual(['spend'])
    expect(rig.log.join('\n')).toContain('the disk is full')
  })

  it('puts the record back and says failed, in the log, when the broker cannot turn a group on', () => {
    const rig = assistantRig(['spend'], { wrap: (use) => ({ ...use, grantPrincipal: () => { throw new Error('the grants file was refused') } }) })
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: false, reason: 'failed' })
    expect(held(rig, TOKENS)).toEqual(['spend'])
    expect(broker(rig)).not.toContain('publish')
    expect(rig.log.join('\n')).toMatch(/publish.*not turned on.*the grants file was refused/s)
  })

  it('puts the record back and says failed when the broker cannot turn a group off', () => {
    const rig = assistantRig(['spend', 'publish'], { wrap: (use) => ({ ...use, revokePrincipal: () => { throw new Error('the grants file was refused') } }) })
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', false)).toEqual({ ok: false, reason: 'failed' })
    expect(held(rig, TOKENS)).toEqual(['spend', 'publish'])
    expect(broker(rig)).toContain('publish')
    expect(rig.log.join('\n')).toContain('the grants file was refused')
  })

  it('puts the broker back too when it failed after changing its memory, as a disk that refuses a write does', () => {
    const rig = assistantRig(['spend'], { wrap: (use) => ({ ...use, grantPrincipal: (principal, plan, given, context) => { use.grantPrincipal(principal, plan, given, context); throw new Error('the write was refused') } }) })
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: false, reason: 'failed' })
    expect(held(rig, TOKENS)).toEqual(['spend'])
    expect(broker(rig)).not.toContain('publish')
  })

  it('does not give a group back that the broker dropped before its write failed: the record is put back and the person is told it failed', () => {
    const rig = assistantRig(['spend', 'publish'], { wrap: (use) => ({ ...use, revokePrincipal: (principal, code, group) => { use.revokePrincipal(principal, code, group); throw new Error('the write was refused') } }) })
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', false)).toEqual({ ok: false, reason: 'failed' })
    expect(held(rig, TOKENS)).toEqual(['spend', 'publish'])
    expect(broker(rig)).not.toContain('publish')
    expect(rig.log.join('\n')).toContain('the write was refused')
  })

  it('says the record was not put back when that also fails', () => {
    const rig = assistantRig(['spend'], { wrap: (use) => ({ ...use, grantPrincipal: () => { throw new Error('the grants file was refused') } }) })
    const keep = rig.service.grants.put.bind(rig.service.grants)
    const put = vi.spyOn(rig.service.grants, 'put')
    put.mockImplementationOnce(keep)
    put.mockImplementationOnce(() => { throw new Error('the disk went') })
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: false, reason: 'failed' })
    expect(rig.log.join('\n')).toContain('the disk went')
  })
})

describe('the page of one integration is the only door', () => {
  it('has the command beside setGrant, and nothing an integration or a site sends reaches it', async () => {
    const { integrationsDomain } = await import('../integrations-domain.js')
    const rig = assistantRig(['spend'])
    const domain = integrationsDomain({ service: rig.service, modules: [], detail: rig.facts })
    const caller = { page: 'settings' as const, contents: {} as never }
    const ask = async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
    expect(await ask({ type: 'setUseGroup', id: AGENT_ID, code: TOKENS, group: 'publish', on: true })).toEqual({ ok: true })
    expect(held(rig, TOKENS)).toEqual(['spend', 'publish'])
    for (const bad of [{ id: 3 }, { code: 3 }, { group: 3 }, { on: 'yes' }, { on: undefined }, { id: '' }, { code: 'x'.repeat(5000) }]) {
      expect(await ask({ type: 'setUseGroup', id: AGENT_ID, code: TOKENS, group: 'publish', on: false, ...bad })).toEqual({ ok: false, reason: 'invalid-request' })
    }
    expect(held(rig, TOKENS)).toEqual(['spend', 'publish'])
  })
})
