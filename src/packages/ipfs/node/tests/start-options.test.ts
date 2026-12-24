import { describe, expect, it } from 'vitest'
import { askStartQuestions } from '../start-options.js'
import type { StartQuestions } from '../start-options.js'
import { startTable } from '../start-table.js'

const later = <T>(value: T, turns = 5): Promise<T> => new Promise((resolve) => { const step = (left: number): void => { if (left === 0) resolve(value); else queueMicrotask(() => { step(left - 1) }) }; step(turns) })

/** The questions of a start, each answering later, with what happened in the order it did. */
function questions (happened: string[]): StartQuestions {
  const say = async <T>(name: string, value: T, turns?: number): Promise<T> => {
    happened.push(`${name} asked`)
    const answer = await later(value, turns)
    happened.push(`${name} answered`)
    return answer
  }
  return {
    base: { features: 'add' },
    secret: async () => await say('secret', { value: 'k', kept: true }),
    clock: async () => await say('clock', undefined),
    openChoice: async () => await say('choice', undefined),
    settlePort: async () => await say('port', undefined, 20),
    routing: async () => await say('routing', { routing: 'dht' }),
    portOptions: () => { happened.push('port options read'); return { publish: '1' } },
    extraRoots: async () => await say('roots', 'PEM')
  }
}

describe('what a start asks', () => {
  it('asks what does not depend on each other at once, settles the port after the choice is taken and reads the options after the port is settled', async () => {
    const happened: string[] = []
    const answers = await askStartQuestions(questions(happened), startTable())
    expect(answers).toEqual({ secret: { value: 'k', kept: true }, options: { features: 'add', routing: 'dht', publish: '1' }, extraRoots: 'PEM' })
    const at = (entry: string): number => happened.indexOf(entry)
    for (const name of ['secret', 'clock', 'choice', 'routing', 'roots']) expect(at(`${name} asked`), name).toBeLessThan(at('secret answered'))
    expect(at('port asked')).toBeGreaterThan(at('choice answered'))
    expect(at('port options read')).toBeGreaterThan(at('port answered'))
  })
})

describe('the table of a start', () => {
  it('says once, when the node is first handed a connection, how long each step was under way, counting overlapping stretches once', async () => {
    let now = 0
    const table = startTable(() => now)
    table.spent('read', 0, 100)
    table.spent('read', 50, 120)
    table.spent('hashed', 120, 130.4)
    expect(table.handed()).toBeUndefined()
    now = 200
    table.running()
    now = 260
    expect(table.handed()).toBe('[ipfs-node] started in 260 ms: secret 0, router 0, roots 0, files read 120, hashed 10, compiled 0, store and listener 60')
    expect(table.handed()).toBeUndefined()
  })
})
