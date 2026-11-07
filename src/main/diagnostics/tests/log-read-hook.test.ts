import { afterEach, describe, expect, it } from 'vitest'
import { logReadReading, setLogReadReader } from '../log-read-hook.js'

const NOTHING = {
  ethereum: { answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 },
  gnosis: { answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 }
}

afterEach(() => { setLogReadReader(() => NOTHING) })

describe('reading the ends of the log reads before the providers have filled the hook, or in a unit test', () => {
  it('finds none, for both chains', () => {
    expect(logReadReading()).toEqual(NOTHING)
  })
})

describe('reading the ends of the log reads once the providers have filled the hook', () => {
  it('gives what the reader says, as it is now', () => {
    let answered = 1
    setLogReadReader(() => ({ ...NOTHING, gnosis: { ...NOTHING.gnosis, answered } }))
    expect(logReadReading().gnosis.answered).toBe(1)
    answered = 2
    expect(logReadReading().gnosis.answered).toBe(2)
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setLogReadReader(() => { throw new Error('the providers are gone') })
    expect(logReadReading()).toEqual(NOTHING)
  })
})
