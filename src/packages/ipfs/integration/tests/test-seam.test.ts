import { describe, expect, it } from 'vitest'
import { ipfsTestFrom, ipfsTestOf, TEST_VALUE_NAME } from '../test-seam.js'

describe('the test value the IPFS reader is lent', () => {
  it('names the wait before the node is asked again, a positive whole number of milliseconds', () => {
    expect(ipfsTestOf('{"retryWaitMs":1500}')).toEqual({ retryWaitMs: 1500 })
    expect(ipfsTestOf(' {"retryWaitMs": 1, "other": true} ')).toEqual({ retryWaitMs: 1 })
  })

  it('names how long after the node starts its answer about being reached counts, a whole number of milliseconds, 0 for at once', () => {
    expect(ipfsTestOf('{"settleMs":0}')).toEqual({ settleMs: 0 })
    expect(ipfsTestOf('{"retryWaitMs":500,"settleMs":250}')).toEqual({ retryWaitMs: 500, settleMs: 250 })
    for (const text of ['{"settleMs":-1}', '{"settleMs":1.5}', '{"settleMs":"0"}', '{"settleMs":1e999}']) expect(ipfsTestOf(text), text).toBeUndefined()
    expect(ipfsTestOf('{"retryWaitMs":500,"settleMs":-1}')).toEqual({ retryWaitMs: 500 })
  })

  it('says the node is a stand-in the page starts when the value says true, and leaves out anything else', () => {
    expect(ipfsTestOf('{"starts":true}')).toEqual({ starts: true })
    expect(ipfsTestOf('{"retryWaitMs":500,"starts":true}')).toEqual({ retryWaitMs: 500, starts: true })
    for (const text of ['{"starts":false}', '{"starts":"true"}', '{"starts":1}']) expect(ipfsTestOf(text), text).toBeUndefined()
  })

  it('leaves out no text, text that is not a JSON object, and any wait that is not a positive whole number', () => {
    for (const text of [undefined, '', '  ', '{', '[]', '"text"', 'null', '{}', '{"retryWaitMs":0}', '{"retryWaitMs":-1}', '{"retryWaitMs":1.5}', '{"retryWaitMs":"500"}', '{"retryWaitMs":1e999}']) expect(ipfsTestOf(text), String(text)).toBeUndefined()
  })

  it('is read from the host\'s test value under the package\'s name, and from nothing on a host that has none', () => {
    const asked: string[] = []
    const surface = { testValue: (name: string) => { asked.push(name); return '{"retryWaitMs":500}' } } as never
    expect(ipfsTestFrom(surface)).toEqual({ retryWaitMs: 500 })
    expect(asked).toEqual([TEST_VALUE_NAME])
    expect(TEST_VALUE_NAME).toBe('orivon.ipfs')
    expect(ipfsTestFrom({} as never)).toBeUndefined()
  })
})
