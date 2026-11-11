import { describe, expect, it } from 'vitest'
import { NAME_CHANGE_OUTCOMES, NAME_JUDGEMENTS, nameChangeReading, nameChangesStated, nameJudgementReading, nameJudgementsStated, noJudgements, setNameChangeReader, setNameJudgementReader } from '../../diagnostics/name-change-hook.js'
import { NameChangeStats } from '../name-change-stats.js'

describe('the count of the changes of where a name points', () => {
  it('starts every outcome at zero and counts each ending under its own outcome', () => {
    const stats = new NameChangeStats()
    expect(Object.keys(stats.reading())).toEqual([...NAME_CHANGE_OUTCOMES])
    expect(Object.values(stats.reading()).every((count) => count === 0)).toBe(true)
    stats.noted('seen')
    stats.noted('seen')
    stats.noted('declined')
    expect(stats.reading()).toMatchObject({ seen: 2, declined: 1, sent: 0 })
  })

  it('writes one line for each ending, naming the outcome and nothing else', () => {
    const lines: string[] = []
    const stats = new NameChangeStats((line) => { lines.push(line) })
    stats.noted('not-manager')
    expect(lines).toEqual(['[names] record change: not-manager'])
  })

  it('hands out a copy, so a report cannot change the count', () => {
    const stats = new NameChangeStats()
    const reading = stats.reading() as Record<string, number>
    reading['sent'] = 99
    expect(stats.reading().sent).toBe(0)
  })
})

describe('the report\'s reader of the changes', () => {
  it('reads nothing changed before the resolver is installed, and what the installed reader says after', () => {
    const none = nameChangeReading()
    expect(Object.values(none).every((count) => count === 0)).toBe(true)
    const stats = new NameChangeStats()
    stats.noted('sent')
    setNameChangeReader(() => stats.reading())
    expect(nameChangeReading().sent).toBe(1)
    setNameChangeReader(() => { throw new Error('gone') })
    expect(nameChangeReading()).toEqual(none)
  })

  it('restates a reading outcome by outcome', () => {
    const wider = { ...new NameChangeStats().reading(), name: 'site.eth' }
    expect(Object.keys(nameChangesStated(wider))).toEqual([...NAME_CHANGE_OUTCOMES])
  })
})

describe('the count of what the judgement of a name found', () => {
  const everything = { registry: 'v2', own: false, setter: 'name', mirrored: true, otherRecords: 'inherited' } as const

  it('starts every word of every group at zero', () => {
    const stats = new NameChangeStats()
    expect(Object.keys(stats.judgements())).toEqual(Object.keys(NAME_JUDGEMENTS))
    for (const [group, words] of Object.entries(NAME_JUDGEMENTS)) {
      expect(Object.keys((stats.judgements() as unknown as Record<string, object>)[group] as object), group).toEqual([...words])
    }
    expect(Object.values(stats.judgements()).flatMap((words) => Object.values(words)).every((count) => count === 0)).toBe(true)
  })

  it('counts a judged name under its registry, its entry, its setter and its resolver, and the warning it carries', () => {
    const stats = new NameChangeStats()
    stats.judged(everything)
    stats.judged({ registry: 'v1', own: true, setter: 'node', mirrored: false })
    stats.judged({ ...everything, otherRecords: 'unknown' })
    expect(stats.judgements()).toEqual({
      registry: { v1: 1, v2: 2 }, entry: { own: 1, ancestor: 2 }, setter: { name: 2, node: 1 }, resolver: { direct: 1, mirrored: 2 },
      records: { inherited: 1, unknown: 1 }, unjudged: { owner: 0, 'resolver-not-found': 0, 'resolver-not-judged': 0, 'resolver-not-read': 0, 'v2-refuses': 0 }
    })
  })

  it('counts a name it could not judge under its reason, and a name that was judged under none', () => {
    const stats = new NameChangeStats()
    stats.refused('v2-refuses')
    stats.refused('v2-refuses')
    stats.refused('owner')
    expect(stats.judgements().unjudged).toMatchObject({ owner: 1, 'v2-refuses': 2, 'resolver-not-found': 0 })
    expect(stats.judgements().registry).toEqual({ v1: 0, v2: 0 })
  })

  it('writes one line for each, in the fixed words and nothing else', () => {
    const lines: string[] = []
    const stats = new NameChangeStats((line) => { lines.push(line) })
    stats.judged(everything)
    stats.refused('resolver-not-found')
    expect(lines).toEqual(['[names] record judged: registry v2, entry ancestor, setter name, resolver mirrored, records inherited', '[names] record judged: not judged, resolver-not-found'])
  })

  it('hands out a copy, so a report cannot change the count', () => {
    const stats = new NameChangeStats()
    stats.judged(everything)
    const reading = stats.judgements() as unknown as Record<string, Record<string, number>>
    ;(reading['registry'] as Record<string, number>)['v2'] = 99
    expect(stats.judgements().registry.v2).toBe(1)
  })

  it('reads nothing judged before the resolver is installed, what the installed reader says after, and nothing when it throws', () => {
    expect(nameJudgementReading()).toEqual(noJudgements())
    const stats = new NameChangeStats()
    stats.judged(everything)
    setNameJudgementReader(() => stats.judgements())
    expect(nameJudgementReading().registry.v2).toBe(1)
    setNameJudgementReader(() => { throw new Error('gone') })
    expect(nameJudgementReading()).toEqual(noJudgements())
  })

  it('restates a reading word by word, and counts a word it does not know or a count that is no number as nothing', () => {
    const wider = { ...noJudgements(), name: 'site.eth', setter: { name: 2, node: Number.NaN, other: 5 } }
    const stated = nameJudgementsStated(wider as never)
    expect(Object.keys(stated)).toEqual(Object.keys(NAME_JUDGEMENTS))
    expect(stated.setter).toEqual({ name: 2, node: 0 })
    expect(nameJudgementsStated({} as never)).toEqual(noJudgements())
  })
})
