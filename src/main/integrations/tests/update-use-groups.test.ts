// An update that widens an integration asks only about the code it did not use before. The groups of a code the person switched in the
// integration's entry are what the record and the broker hold afterwards: one turned on is still on, one turned off is not given back.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { entryCommands } from '../entry-commands.js'
import { useGroupSettings } from '../use-groups.js'
import { ORIGIN, createRig, scoreDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const CODE = 'ETH_NET_0_1'
const ID = `${ORIGIN}#score`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'score') ?? ''
const ALSO = 'BTC_NET_0_1'
const declared = (more = false) => scoreDeclaration({ uses: [{ code: CODE, optional: true, why: 'To read the contracts a site is built on.' }, ...(more ? [{ code: ALSO, optional: true, why: 'To read the chain it also rates.' }] : [])] })

/** The site installed with every group of its optional use on, or, with `left`, with only those switched on. */
async function installed (left?: readonly string[]) {
  const made = createRig({ site: { integrations: [declared()] } })
  rigs.push(made)
  if (left !== undefined) made.script.on = (spec) => (spec.choices ?? []).filter((choice) => choice.fixed === true || left.some((group) => choice.message.includes(`(${group})`))).map((choice) => choice.id)
  const up = updatesRig(made)
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  const facts = { titleOf: () => undefined, healthOf: () => ({ status: 'working' as const }), connectionOf: async () => 'not rated' as const, siteGrants: () => [], restarts: new Map(), useGroups: useGroupSettings({ view: made.registry.view }, () => ({ use: made.use })) }
  return { made, up, commands: entryCommands(made.integrations, facts, () => {}) }
}

const held = (made: Rig): readonly string[] => made.integrations.grants.get(PRINCIPAL)?.uses.find((use) => use.code === CODE)?.groups ?? []
const functions = (made: Rig): readonly string[] => made.use.handleForPrincipal(PRINCIPAL, CODE, { provided: true })?.functions ?? []

describe('an update after the person switched a group in the entry', () => {
  it('keeps a group that was turned on', async () => {
    const { made, up, commands } = await installed(['read'])
    expect(held(made)).toEqual(['read'])
    expect(commands.setUseGroup(ID, CODE, 'broadcast', true)).toEqual({ ok: true })
    expect(functions(made)).toContain('sendRawTransaction')

    made.serve({ version: '2.0.0', integrations: [declared(true)] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(held(made)).toEqual(['read', 'broadcast'])
    expect(functions(made)).toContain('sendRawTransaction')
  })

  it('does not give back a group that was turned off', async () => {
    const { made, up, commands } = await installed()
    expect(held(made)).toEqual(['read', 'broadcast'])
    expect(commands.setUseGroup(ID, CODE, 'broadcast', false)).toEqual({ ok: true })

    made.serve({ version: '2.0.0', integrations: [declared(true)] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(held(made)).toEqual(['read'])
    expect(functions(made)).not.toContain('sendRawTransaction')
  })
})

describe('an update whose declaration no longer lists a use', () => {
  it('takes its groups from the broker and the record, with no question', async () => {
    const { made, up } = await installed()
    made.asked.length = 0

    made.serve({ version: '2.0.0', integrations: [scoreDeclaration()] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(made.asked).toEqual([])
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([])
    expect(made.use.handleForPrincipal(PRINCIPAL, CODE, { provided: true })).toBeNull()
  })
})
