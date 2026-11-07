import { describe, expect, it } from 'vitest'
import { NAME_CHANGE_OUTCOMES, nameChangeReading, nameChangesStated, setNameChangeReader } from '../../diagnostics/name-change-hook.js'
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
