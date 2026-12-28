// An installed row whose declaration today's rules refuse whole (a use it cannot do without is what a rule is about) has no use an install would offer, so its entry offers no switch to turn one on:
// the optional uses beside the one the rule is about are refused with it, though each alone breaks no rule.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { DetailReply } from '../entry-commands.js'
import { ruleOfThisVersion } from '../install-refusals.js'
import { judgeUses } from '../left-off-uses.js'
import { plannedUses } from '../planned-uses.js'
import { installReachRefusals } from '../reach-checks.js'
import { AGENT, AGENT_ID, ASSISTANT, CHAIN, KEYS, TOKENS, assistantRig } from './use-groups-rig.js'

/** The assistant that declares a connection and cannot do without the keys code: a rule is about that use, and the optional tokens use stands beside it. */
const KEYS_REQUIRED: Integration = { ...ASSISTANT, uses: [{ code: CHAIN, why: 'It reads the chain.' }, { code: TOKENS, optional: true, why: 'It spends tokens and may publish.' }, { code: KEYS, why: 'It signs.' }] }

describe('an installed row whose declaration is refused whole', () => {
  it('is refused whole by the rules, with no optional use left off for it', () => {
    const rig = assistantRig(['spend'], { declaration: KEYS_REQUIRED })
    const judged = judgeUses(KEYS_REQUIRED, plannedUses(KEYS_REQUIRED, rig.standards), (considered) => installReachRefusals(KEYS_REQUIRED, considered, rig.standards.view))
    expect(judged.refusals.length).toBeGreaterThan(0)
    expect(judged.leftOff).toEqual([])
  })

  it('cannot have the optional use beside it switched on, and the entry shows that rule on it', async () => {
    const rig = assistantRig(['spend'], { declaration: KEYS_REQUIRED })
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toMatchObject({ ok: false })
    expect(rig.ledger.has(AGENT, TOKENS, 'publish')).toBe(false)
    const reply = await rig.commands.entry(AGENT_ID) as Extract<DetailReply, { entry: unknown }>
    const rows = reply.entry.uses.find((use) => use.code === TOKENS)?.groups ?? []
    expect(rows.find((row) => row.id === 'publish')).toMatchObject({ on: false, switchable: false, leftOff: expect.stringContaining(TOKENS) })
  })

  it('says of a use no rule is about that it is refused with its integration, and of the use a rule is about that the rule refuses it', async () => {
    const rig = assistantRig(['spend'], { declaration: KEYS_REQUIRED })
    const reply = await rig.commands.entry(AGENT_ID) as Extract<DetailReply, { entry: unknown }>
    const wordsOf = (code: string): readonly (string | undefined)[] => (reply.entry.uses.find((use) => use.code === code)?.groups ?? []).map((row) => row.leftOff)
    // The keys code is what the rule is about.
    expect(new Set(wordsOf(KEYS))).toEqual(new Set([ruleOfThisVersion(KEYS_REQUIRED.type, KEYS)]))
    // The optional tokens use and the chain read each break no rule alone: neither is said to be refused by one.
    for (const code of [TOKENS, CHAIN]) {
      for (const words of wordsOf(code)) {
        expect(words, code).toContain('a use it cannot do without')
        expect(words, code).toContain(code)
        expect(words, code).not.toBe(ruleOfThisVersion(KEYS_REQUIRED.type, code))
      }
    }
  })

  it('still lets the person take away a group it holds', () => {
    const rig = assistantRig(['spend'], { declaration: KEYS_REQUIRED })
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', false)).toEqual({ ok: true })
    expect(rig.ledger.has(AGENT, TOKENS, 'spend')).toBe(false)
  })

  it('is no change for a declaration no rule refuses: its optional use is a switch', () => {
    const rig = assistantRig(['spend'])
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'publish', true)).toEqual({ ok: true })
  })
})
