import { beforeEach, describe, expect, it } from 'vitest'
import { DECLARED_CALL_OUTCOMES, NAME_JUDGEMENTS, countDeclaredCall, countNameJudgement, declaredCallReading, declaredCallsStated, nameJudgementReading, nameJudgementsStated, noJudgements, resetDeclaredCalls } from '../declared-call-hook.js'

beforeEach(resetDeclaredCalls)

describe('the counts of the name calls a report tells', () => {
  it('start at zero for every outcome and every word of every group', () => {
    expect(declaredCallReading()).toEqual(Object.fromEntries(DECLARED_CALL_OUTCOMES.map((outcome) => [outcome, 0])))
    expect(nameJudgementReading()).toEqual(noJudgements())
    expect(Object.keys(nameJudgementReading())).toEqual(Object.keys(NAME_JUDGEMENTS))
  })

  it('count each ending and each finding once as it is told', () => {
    countDeclaredCall('told')
    countDeclaredCall('told')
    countDeclaredCall('refused')
    countNameJudgement('landed', 'seen')
    countNameJudgement('landed', 'not-seen-yet')
    countNameJudgement('landed', 'not-seen-yet')
    expect(declaredCallReading()).toMatchObject({ told: 2, refused: 1, named: 0 })
    expect(nameJudgementReading()).toMatchObject({ landed: { seen: 1, 'not-seen-yet': 2 } })
  })

  it('are read as copies: a reading kept cannot be moved by the counts after it, nor move them', () => {
    const before = declaredCallReading()
    const judged = nameJudgementReading()
    countDeclaredCall('named')
    countNameJudgement('landed', 'not-seen-yet')
    expect(before.named).toBe(0)
    expect(judged.landed['not-seen-yet']).toBe(0)
    ;(before as unknown as Record<string, number>)['told'] = 9
    ;(judged.landed as unknown as Record<string, number>)['seen'] = 9
    expect(declaredCallReading().told).toBe(0)
    expect(nameJudgementReading().landed.seen).toBe(0)
  })

  it('are restated word by word, so a reading that knows more cannot put a name, an address or a hash in a report', () => {
    const wider = { ...declaredCallReading(), 'site.eth': 3, transaction: 7 } as never
    expect(Object.keys(declaredCallsStated(wider))).toEqual([...DECLARED_CALL_OUTCOMES])
    const judgements = { ...nameJudgementReading(), name: 'site.eth', landed: { seen: 'x', 'not-seen-yet': 2, '0x2553': 5 } } as never
    expect(nameJudgementsStated(judgements).landed).toEqual({ seen: 0, 'not-seen-yet': 2 })
    expect(JSON.stringify(nameJudgementsStated(judgements))).not.toMatch(/site\.eth|0x2553/)
  })
})
