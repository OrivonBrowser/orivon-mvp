// Taking a group away in the entry reaches the broker even when the record already reads it off, because revoking is idempotent: whatever left the two disagreeing, the person can take back
// what the entry cannot show them. A failed update leaves none of that behind (`install-left-off.test.ts`): its undo gives the broker what the stored record lists.
import { describe, expect, it } from 'vitest'
import { AGENT, AGENT_ID, TOKENS, assistantRig } from './use-groups-rig.js'
import type { Rig } from './use-groups-rig.js'

/** A record and a broker that disagree: the record holds none of the tokens groups, the broker still holds `spend`. */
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
