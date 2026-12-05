import { beforeEach, describe, expect, it } from 'vitest'
import { NAME_CHANGE_OUTCOMES, NAME_JUDGEMENTS, countNameChange, countNameJudgement, nameChangeReading, nameChangesStated, nameJudgementReading, nameJudgementsStated, noJudgements, resetNameCalls } from '../name-change-hook.js'

beforeEach(resetNameCalls)

describe('the counts of the name calls a report tells', () => {
  it('start at zero for every outcome and every word of every group', () => {
    expect(nameChangeReading()).toEqual(Object.fromEntries(NAME_CHANGE_OUTCOMES.map((outcome) => [outcome, 0])))
    expect(nameJudgementReading()).toEqual(noJudgements())
    expect(Object.keys(nameJudgementReading())).toEqual(Object.keys(NAME_JUDGEMENTS))
  })

  it('count each ending and each finding once as it is told', () => {
    countNameChange('read')
    countNameChange('read')
    countNameChange('dormant')
    countNameJudgement('now', 'proven')
    countNameJudgement('records', 'inherited')
    countNameJudgement('unread', 'some-silent')
    countNameJudgement('landed', 'seen')
    countNameJudgement('landed', 'not-seen-yet')
    countNameJudgement('landed', 'not-seen-yet')
    expect(nameChangeReading()).toMatchObject({ read: 2, dormant: 1, changed: 0 })
    expect(nameJudgementReading()).toMatchObject({ now: { proven: 1 }, records: { inherited: 1, set: 0 }, landed: { seen: 1, 'not-seen-yet': 2 }, unread: { 'some-silent': 1 } })
  })

  it('are read as copies: a reading kept cannot be moved by the counts after it, nor move them', () => {
    const before = nameChangeReading()
    const judged = nameJudgementReading()
    countNameChange('changed')
    countNameJudgement('now', 'none')
    expect(before.changed).toBe(0)
    expect(judged.now.none).toBe(0)
    ;(before as unknown as Record<string, number>)['read'] = 9
    ;(judged.now as unknown as Record<string, number>)['proven'] = 9
    expect(nameChangeReading().read).toBe(0)
    expect(nameJudgementReading().now.proven).toBe(0)
  })

  it('are restated word by word, so a reading that knows more cannot put a name, an address or a hash in a report', () => {
    const wider = { ...nameChangeReading(), 'site.eth': 3, transaction: 7 } as never
    expect(Object.keys(nameChangesStated(wider))).toEqual([...NAME_CHANGE_OUTCOMES])
    const judgements = { ...nameJudgementReading(), name: 'site.eth', now: { proven: 1, unproven: 'x', unread: Number.NaN, none: 2, '0x2553': 5 } } as never
    expect(nameJudgementsStated(judgements).now).toEqual({ proven: 1, unproven: 0, unread: 0, none: 2 })
    expect(JSON.stringify(nameJudgementsStated(judgements))).not.toMatch(/site\.eth|0x2553/)
  })
})
