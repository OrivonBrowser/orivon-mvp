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
    countNameChange('told')
    countNameChange('told')
    countNameChange('refused')
    countNameJudgement('landed', 'seen')
    countNameJudgement('landed', 'not-seen-yet')
    countNameJudgement('landed', 'not-seen-yet')
    expect(nameChangeReading()).toMatchObject({ told: 2, refused: 1, named: 0 })
    expect(nameJudgementReading()).toMatchObject({ landed: { seen: 1, 'not-seen-yet': 2 } })
  })

  it('are read as copies: a reading kept cannot be moved by the counts after it, nor move them', () => {
    const before = nameChangeReading()
    const judged = nameJudgementReading()
    countNameChange('named')
    countNameJudgement('landed', 'not-seen-yet')
    expect(before.named).toBe(0)
    expect(judged.landed['not-seen-yet']).toBe(0)
    ;(before as unknown as Record<string, number>)['told'] = 9
    ;(judged.landed as unknown as Record<string, number>)['seen'] = 9
    expect(nameChangeReading().told).toBe(0)
    expect(nameJudgementReading().landed.seen).toBe(0)
  })

  it('are restated word by word, so a reading that knows more cannot put a name, an address or a hash in a report', () => {
    const wider = { ...nameChangeReading(), 'site.eth': 3, transaction: 7 } as never
    expect(Object.keys(nameChangesStated(wider))).toEqual([...NAME_CHANGE_OUTCOMES])
    const judgements = { ...nameJudgementReading(), name: 'site.eth', landed: { seen: 'x', 'not-seen-yet': 2, '0x2553': 5 } } as never
    expect(nameJudgementsStated(judgements).landed).toEqual({ seen: 0, 'not-seen-yet': 2 })
    expect(JSON.stringify(nameJudgementsStated(judgements))).not.toMatch(/site\.eth|0x2553/)
  })
})
