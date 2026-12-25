import { describe, expect, it } from 'vitest'
import { READING_GLOBAL, READ_GLOBAL, TEST_VALUE_NAME, heliosTestFrom, heliosTestOf, offerRead, offerReading } from '../test-seam.js'

describe('what a test run lends the Helios page', () => {
  it('reads loopback beacon servers and the age the release\'s checkpoint is taken to be', () => {
    expect(heliosTestOf(JSON.stringify({ beaconApis: ['http://127.0.0.1:4001', 'http://localhost:4002'], shippedCheckpointAgeDays: 30 }))).toEqual({ beaconApis: ['http://127.0.0.1:4001', 'http://localhost:4002'], shippedAgeDays: 30 })
    expect(heliosTestOf(JSON.stringify({ shippedCheckpointAgeDays: 0 }))).toEqual({ shippedAgeDays: 0 })
  })

  it('reads the instant the client of Gnosis Chain takes as the time, only as a positive whole number of ms', () => {
    expect(heliosTestOf(JSON.stringify({ gnosisClockMs: 1_783_000_000_000 }))).toEqual({ gnosisClockMs: 1_783_000_000_000 })
    for (const bad of ['soon', -5, 0, 1.5]) expect(heliosTestOf(JSON.stringify({ gnosisClockMs: bad })), String(bad)).toBeUndefined()
  })

  it('reads the light client\'s own stand-in servers, both kinds or neither, and the root the release\'s checkpoint is taken to be', () => {
    const root = `0x${'a'.repeat(64)}`
    const [rpc, first, second] = ['http://127.0.0.1:4001', 'http://127.0.0.1:4002', 'http://127.0.0.1:4003']
    expect(heliosTestOf(JSON.stringify({ executionRpcs: [rpc], lightBeacons: [first, second], shippedCheckpointRoot: root, shippedCheckpointAgeDays: 0 })))
      .toEqual({ lightClient: { executionRpcs: [rpc], logRpcs: [], consensusRpc: first, consensusFallbackRpcs: [second] }, shippedRoot: root, shippedAgeDays: 0 })
    for (const half of [{ executionRpcs: [rpc] }, { lightBeacons: [first] }, { executionRpcs: ['https://rpc.example.com'], lightBeacons: [first] }, { shippedCheckpointRoot: '0x12' }]) expect(heliosTestOf(JSON.stringify(half)), JSON.stringify(half)).toBeUndefined()
  })

  it('leaves out a server that is not on this computer, and an age that is not a number of days, and lends nothing when none is left', () => {
    expect(heliosTestOf(JSON.stringify({ beaconApis: ['https://beacon.example.com', 'http://127.0.0.1:4001/path', 7], shippedCheckpointAgeDays: -1 }))).toBeUndefined()
    expect(heliosTestOf(JSON.stringify({ beaconApis: ['https://beacon.example.com', 'http://127.0.0.1:4001'], shippedCheckpointAgeDays: 'old' }))).toEqual({ beaconApis: ['http://127.0.0.1:4001'] })
  })

  it('lends nothing for no text, text that is not a JSON object, and an object that names nothing', () => {
    for (const text of [undefined, '', '  ', '{', '[]', '"text"', 'null', '{}']) expect(heliosTestOf(text), String(text)).toBeUndefined()
  })

  it('asks the browser for the value given under the package\'s name, and gets none in an ordinary build, which has no such member', () => {
    const asked: string[] = []
    const surface = { testValue: (name: string) => { asked.push(name); return JSON.stringify({ shippedCheckpointAgeDays: 30 }) } } as never
    expect(heliosTestFrom(surface)).toEqual({ shippedAgeDays: 30 })
    expect(asked).toEqual([TEST_VALUE_NAME])
    expect(heliosTestFrom({} as never)).toBeUndefined()
  })

  it('offers the reading to a test as a function of the page, and to nobody when the page was given no test value', () => {
    const lent: Record<string, unknown> = {}
    const none: Record<string, unknown> = {}
    const reading = (): never => ({ ok: true, source: 'release', ageSeconds: 1, asked: [] }) as never
    offerReading(lent, { shippedAgeDays: 1 }, reading)
    offerReading(none, undefined, reading)
    expect(typeof lent[READING_GLOBAL]).toBe('function')
    expect(Object.keys(lent)).toEqual([])
    expect(none[READING_GLOBAL]).toBeUndefined()
  })

  it('offers the raw read of Gnosis Chain to a page that was given a test value, and to no other', () => {
    const lent: Record<string, unknown> = {}
    const none: Record<string, unknown> = {}
    const read = async (): Promise<unknown> => ({ ok: false, failure: 'unavailable', reason: 'why' })
    offerRead(lent, { gnosisClockMs: 1 }, read)
    offerRead(none, undefined, read)
    expect(typeof lent[READ_GLOBAL]).toBe('function')
    expect(Object.keys(lent)).toEqual([])
    expect(none[READ_GLOBAL]).toBeUndefined()
  })
})
