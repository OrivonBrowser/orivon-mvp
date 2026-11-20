// What the page of an integration says when the person switched off the standard of a code it holds a grant of: the use is marked, a site that holds a grant
// of such a code is marked in 'Used by', and a group of it is not given while the standard is off (taking one away never is refused). The broker refuses the code
// whatever the page says; these are what the page is told.
import { describe, expect, it, vi } from 'vitest'
import type { DetailReply } from '../entry-commands.js'
import type { DetailFacts, EntryDetail } from '../entry-detail.js'
import { entryCommands } from '../entry-commands.js'
import { AGENT, AGENT_ID, CHAIN, KEYS, SITE, TOKENS, assistantRig } from './use-groups-rig.js'
import type { Rig } from './use-groups-rig.js'

/** The entry of the assistant as the page reads it, with the standard of each code in `off` switched off. */
async function entryOf (rig: Rig, off: readonly string[], extra: Partial<DetailFacts> = {}, id = AGENT_ID): Promise<EntryDetail> {
  const facts: DetailFacts = { ...rig.facts, standardOff: (code) => off.includes(code), ...extra }
  const reply = await entryCommands(rig.service, facts, () => {}).entry(id) as Extract<DetailReply, { entry: unknown }>
  return reply.entry
}

const markedOf = (entry: EntryDetail): Array<[string, boolean | undefined]> => entry.uses.map((use) => [use.code, use.standardOff])

describe('the uses of an integration whose standard is off', () => {
  it('marks the code it holds a grant of, and no other', async () => {
    const entry = await entryOf(assistantRig(['spend']), [TOKENS])
    expect(markedOf(entry)).toEqual([[CHAIN, undefined], [TOKENS, true], [KEYS, undefined]])
  })

  it('marks nothing for a code it holds no group of, whatever the switch says: there is no grant to stop', async () => {
    const entry = await entryOf(assistantRig([]), [TOKENS, KEYS])
    expect(markedOf(entry)).toEqual([[CHAIN, undefined], [TOKENS, undefined], [KEYS, undefined]])
  })

  it('marks nothing while no switch is read, and nothing once the standard is on again', async () => {
    const rig = assistantRig(['spend'])
    const unread = await entryCommands(rig.service, rig.facts, () => {}).entry(AGENT_ID) as Extract<DetailReply, { entry: unknown }>
    expect(markedOf(unread.entry)).toEqual([[CHAIN, undefined], [TOKENS, undefined], [KEYS, undefined]])
    expect(markedOf(await entryOf(rig, []))).toEqual([[CHAIN, undefined], [TOKENS, undefined], [KEYS, undefined]])
  })

  it('reads the switch at every ask, so the next read after a change says what it is now', async () => {
    const rig = assistantRig(['spend'])
    let off = true
    const facts: DetailFacts = { ...rig.facts, standardOff: () => off }
    const commands = entryCommands(rig.service, facts, () => {})
    const read = async (): Promise<unknown> => ((await commands.entry(AGENT_ID)) as Extract<DetailReply, { entry: unknown }>).entry.uses.find((use) => use.code === TOKENS)?.standardOff
    expect(await read()).toBe(true)
    off = false
    expect(await read()).toBeUndefined()
  })

  it('marks nothing on a built-in, whose calls are the browser\'s own and have no grant to stop', async () => {
    const entry = await entryOf(assistantRig(['spend']), [CHAIN, TOKENS], {}, 'builtin:chain')
    expect(entry.uses.every((use) => use.standardOff === undefined)).toBe(true)
  })
})

describe('the sites that use an integration whose standard is off', () => {
  const held = (...codes: string[]): DetailFacts['siteGrants'] => () => codes.map((code, at) => ({ origin: SITE, code, grantedAt: at + 1 }))

  it('marks a site none of whose grants this integration answers can serve, and leaves one that holds a grant that serves', async () => {
    const rig = assistantRig(['spend'])
    const provides = (await entryOf(rig, [], {}, AGENT_ID)).provides.find((line) => line.label === 'Codes')?.values ?? []
    expect(provides).toContain('ASSIST_0_1')
    const sitesOf = async (off: readonly string[], ...codes: string[]): Promise<EntryDetail['usedBy']> => (await entryOf(rig, off, { siteGrants: held(...codes) })).usedBy
    expect(await sitesOf([], 'ASSIST_0_1')).toEqual([{ site: 'reader.example', grantedAt: 1 }])
    expect(await sitesOf(['ASSIST_0_1'], 'ASSIST_0_1')).toEqual([{ site: 'reader.example', grantedAt: 1, standardOff: true }])
    // A code with no profile serves the codes that name one of its profiles: a site holding both is marked only when neither serves.
    const off = (code: string): boolean => code === 'ASSIST_0_1'
    const both = (await entryOf(rig, [], { standardOff: off, siteGrants: held('ASSIST_0_1', 'ASSIST_0_1_READ') })).usedBy
    expect(both).toEqual([{ site: 'reader.example', grantedAt: 1 }])
  })
})

describe('turning a group on while the standard of its code is off', () => {
  const off = (rig: Rig, ...codes: string[]): ReturnType<typeof entryCommands> =>
    entryCommands(rig.service, { ...rig.facts, standardOff: (code) => codes.includes(code) }, () => {})

  it('is refused, with the record and the broker as they were', () => {
    const rig = assistantRig(['spend'])
    const put = vi.spyOn(rig.service.grants, 'put')
    expect(off(rig, TOKENS).setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: false, reason: 'standard-off' })
    expect(put).not.toHaveBeenCalled()
    expect(rig.record()?.uses.find((use) => use.code === TOKENS)?.groups).toEqual(['spend'])
    expect(rig.use.handleForPrincipal(AGENT, TOKENS, { provided: true })?.functions).not.toContain('publish')
  })

  it('is given once the standard is on, and the standard of another code does not stop it', () => {
    const rig = assistantRig(['spend'])
    expect(off(rig, CHAIN).setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: true })
    expect(rig.record()?.uses.find((use) => use.code === TOKENS)?.groups).toEqual(['spend', 'publish'])
    expect(off(rig).setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: true })
  })

  it('does not refuse a group that is already on: nothing is given, so nothing is refused', () => {
    const rig = assistantRig(['spend'])
    expect(off(rig, TOKENS).setUseGroup(AGENT_ID, TOKENS, 'spend', true)).toEqual({ ok: true })
  })

  it('never refuses taking a group away, so the person can always take a grant back', () => {
    const rig = assistantRig(['spend', 'publish'])
    expect(off(rig, TOKENS).setUseGroup(AGENT_ID, TOKENS, 'publish', false)).toEqual({ ok: true })
    expect(rig.record()?.uses.find((use) => use.code === TOKENS)?.groups).toEqual(['spend'])
    expect(rig.use.handleForPrincipal(AGENT, TOKENS, { provided: true })?.functions).not.toContain('publish')
  })
})
