// What the entry of an integration lists for the groups of a code it uses: the groups the install question offered, in the module's own
// words and at the risk it showed, each a switch, a label that says it is required, or a label that says it is off and cannot be turned on.
import { describe, expect, it } from 'vitest'
import type { DetailReply } from '../entry-commands.js'
import type { DetailUse } from '../entry-detail.js'
import { AGENT_ID, CHAIN, KEYS, TOKENS, assistantRig } from './use-groups-rig.js'
import type { Rig } from './use-groups-rig.js'

async function usesOf (rig: Rig, id = AGENT_ID): Promise<readonly DetailUse[]> {
  const reply = await rig.commands.entry(id) as Extract<DetailReply, { entry: unknown }>
  return reply.entry.uses
}

const groupsOf = (uses: readonly DetailUse[], code: string): unknown => uses.find((use) => use.code === code)?.groups

describe('the groups of a code an installed integration uses', () => {
  it('lists each group the install offered with the module\'s words and the risk it was shown at, on or off by the record', async () => {
    const uses = await usesOf(assistantRig(['spend']))
    expect(groupsOf(uses, TOKENS)).toEqual([
      { id: 'spend', words: 'Spend tokens', rowWords: 'Tokens (spend)', risk: 'low', required: false, on: true, switchable: true },
      { id: 'publish', words: 'Publish a prompt', rowWords: 'Tokens (publish)', risk: 'medium', required: false, on: false, switchable: true }
    ])
  })

  it('marks every group of a use the integration cannot do without as required, and none as a switch', async () => {
    const uses = await usesOf(assistantRig(['spend']))
    expect(groupsOf(uses, CHAIN)).toEqual([
      { id: 'read', words: 'Read your Bitcoin balances and history', rowWords: 'Bitcoin network (read)', risk: 'low', required: true, on: true, switchable: false },
      { id: 'broadcast', words: 'Send transactions you have signed', rowWords: 'Bitcoin network (broadcast)', risk: 'medium', required: true, on: true, switchable: false }
    ])
  })

  it('words each group as the site-info popup words a site\'s row of it, the module\'s title and the group, beside the module\'s own words for what it lets it do', async () => {
    const uses = await usesOf(assistantRig(['spend']))
    const tokens = uses.find((use) => use.code === TOKENS)
    expect(tokens?.title).toBe('Tokens')
    expect(tokens?.groups?.map((group) => group.rowWords)).toEqual(['Tokens (spend)', 'Tokens (publish)'])
  })

  it('does not list a group only the browser uses', async () => {
    const uses = await usesOf(assistantRig(['spend']))
    expect((groupsOf(uses, TOKENS) as Array<{ id: string }>).map((group) => group.id)).not.toContain('inside')
  })

  it('shows a group an install of this declaration would be refused as off and not a switch, and one already on as a switch that can only go off', async () => {
    const rig = assistantRig(['spend'])
    expect(groupsOf(await usesOf(rig), KEYS)).toEqual([{ id: 'sign', words: 'Sign with your keys', rowWords: 'Keys (sign)', risk: 'high', required: false, on: false, switchable: false, leftOff: 'A rule of this version refuses KEYS_0_1@keys.eth to a network node.' }])
    rig.service.grants.put({ ...(rig.record() as NonNullable<ReturnType<Rig['record']>>), uses: [...(rig.record()?.uses ?? []), { code: KEYS, groups: ['sign'] }] })
    expect(groupsOf(await usesOf(rig), KEYS)).toEqual([{ id: 'sign', words: 'Sign with your keys', rowWords: 'Keys (sign)', risk: 'high', required: false, on: true, switchable: true, leftOff: 'A rule of this version refuses KEYS_0_1@keys.eth to a network node.' }])
  })

  it('follows what a change made, with no restart', async () => {
    const rig = assistantRig(['spend'])
    rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)
    expect(groupsOf(await usesOf(rig), TOKENS)).toMatchObject([{ id: 'spend', on: true }, { id: 'publish', on: true }])
    rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', false)
    expect(groupsOf(await usesOf(rig), TOKENS)).toMatchObject([{ id: 'spend', on: false }, { id: 'publish', on: true }])
  })

  it('lists none in a build that cannot change them, and none for a built-in, which has no record', async () => {
    const rig = assistantRig(['spend'])
    const { useGroups: _gone, ...facts } = rig.facts
    const { entryCommands } = await import('../entry-commands.js')
    const reply = await entryCommands(rig.service, facts, () => {}).entry(AGENT_ID) as Extract<DetailReply, { entry: unknown }>
    expect(reply.entry.uses.every((use) => use.groups === undefined)).toBe(true)
    expect((await usesOf(rig, 'builtin:chain')).every((use) => use.groups === undefined)).toBe(true)
  })
})
