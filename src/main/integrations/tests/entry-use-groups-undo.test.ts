// A group the record reads off may still be in the broker: an update that failed and could not put its record back leaves the groups it narrowed there. Taking such a group away in the entry
// reaches the broker all the same, because revoking is idempotent, so the person can always take back what the entry cannot show them.
import { describe, expect, it } from 'vitest'
import { AGENT, AGENT_ID, TOKENS, assistantRig } from './use-groups-rig.js'
import type { Rig } from './use-groups-rig.js'

/** The state a failed undo leaves: the record holds none of the tokens groups, the broker still holds `spend`. */
function narrowedRecordOnly (rig: Rig): void {
  const record = rig.record()
  if (record === undefined) throw new Error('the rig holds no record')
  rig.service.grants.put({ ...record, uses: record.uses.map((use) => use.code === TOKENS ? { ...use, groups: [] } : use) })
}

describe('taking a group away that the record already reads off', () => {
  it('revokes it in the broker, which a failed undo left holding it', () => {
    const rig = assistantRig(['spend'])
    narrowedRecordOnly(rig)
    expect(rig.ledger.has(AGENT, TOKENS, 'spend')).toBe(true)
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', false)).toEqual({ ok: true })
    expect(rig.ledger.has(AGENT, TOKENS, 'spend')).toBe(false)
    expect(rig.record()?.uses.find((use) => use.code === TOKENS)?.groups).toEqual([])
  })

  it('fails when the broker cannot revoke it, and never turns the group on to put it back', () => {
    const rig = assistantRig(['spend'], { wrap: (use) => ({ ...use, revokePrincipal: () => { throw new Error('the grants file was refused') } }) })
    narrowedRecordOnly(rig)
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', false)).toEqual({ ok: false, reason: 'failed' })
    expect(rig.record()?.uses.find((use) => use.code === TOKENS)?.groups).toEqual([])
    expect(rig.ledger.has(AGENT, TOKENS, 'spend')).toBe(true)
  })

  it('does nothing for a group that is off in the broker too', () => {
    const rig = assistantRig(['spend'])
    narrowedRecordOnly(rig)
    rig.ledger.revoke(AGENT, TOKENS, 'spend')
    expect(rig.commands.setUseGroup(AGENT_ID, TOKENS, 'spend', false)).toEqual({ ok: true })
    expect(rig.ledger.has(AGENT, TOKENS, 'spend')).toBe(false)
  })
})
