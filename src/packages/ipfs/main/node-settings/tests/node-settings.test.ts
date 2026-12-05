import { describe, expect, it } from 'vitest'
import type { EarlierSettings, NodeSetting } from '../../../../../main/announce/node-settings-hook.js'
import { EARLIER_KEYS, NODE_DEFAULTS, acceptable, createNodeSettings, valuesOfFile } from '../node-settings.js'
import type { NodeSettingsFile } from '../node-settings.js'

const RELAY = '/dns4/relay.example.org/tcp/443/p2p/12D3KooWGzxzKZYveHXtpG6AsrUJBcWxHBFS2HsEoGTxrMLvKXtf'

function memoryFile (text?: string, failing = false): NodeSettingsFile & { text: string | undefined, writes: number } {
  const file = { text, writes: 0, read: () => file.text, write: (next: string) => { if (failing) return false; file.text = next; file.writes += 1; return true } }
  return file
}

/** The browser's own settings, by the key an earlier version used: what `get` answers, and what was put back to its default. */
function earlierOf (held: Record<string, unknown>): EarlierSettings & { resets: string[] } {
  const resets: string[] = []
  return { get: (key) => held[key], reset: (key) => { resets.push(key); delete held[key] }, resets }
}

describe('the node settings the package holds', () => {
  it('reads as the defaults until the person sets one: the lookup service on, no relay, published sites announced', () => {
    const settings = createNodeSettings(undefined)
    expect(settings.view()).toEqual(NODE_DEFAULTS)
    expect([settings.lookupService(), settings.publishRelay(), settings.keepAnnounced()]).toEqual([true, '', true])
  })

  it('takes a switch as a boolean and the relay as empty or a relay address, and refuses the rest without changing anything', () => {
    expect(acceptable('lookupService', 'yes')).toBe(false)
    expect(acceptable('keepAnnounced', 0)).toBe(false)
    expect(acceptable('publishRelay', 'not an address')).toBe(false)
    expect(acceptable('publishRelay', RELAY)).toBe(true)
    expect(acceptable('publishRelay', '')).toBe(true)
    const settings = createNodeSettings(undefined)
    expect(settings.set('relay', 'not an address')).toBe(false)
    expect(settings.set('lookupService', 'off')).toBe(false)
    expect(settings.view()).toEqual(NODE_DEFAULTS)
  })

  it('keeps what the person sets in its file, apart from the browser\'s own, and reads it back in the next run', () => {
    const file = memoryFile()
    const settings = createNodeSettings(file)
    expect(settings.set('announce', false)).toBe(true)
    expect(settings.set('relay', RELAY)).toBe(true)
    expect(JSON.parse(file.text ?? '{}')).toEqual({ version: 1, values: { keepAnnounced: false, publishRelay: RELAY } })
    expect(createNodeSettings(file).view()).toEqual({ lookupService: true, publishRelay: RELAY, keepAnnounced: false })
  })

  it('starts from the text the opening profile held when it has no file of its own, keeps its changes for the run, and reads text that is not its own as the defaults', () => {
    const held = JSON.stringify({ version: 1, values: { lookupService: false, publishRelay: RELAY } })
    const settings = createNodeSettings(undefined, undefined, held)
    expect(settings.view()).toEqual({ lookupService: false, publishRelay: RELAY, keepAnnounced: true })
    expect(settings.set('lookupService', true)).toBe(true)
    expect(settings.lookupService()).toBe(true)
    expect(createNodeSettings(undefined, undefined, held).lookupService(), 'the next run starts from what the profile holds again').toBe(false)
    expect(createNodeSettings(undefined, undefined, 'not json').view()).toEqual(NODE_DEFAULTS)
    const file = memoryFile(JSON.stringify({ version: 1, values: { keepAnnounced: false } }))
    expect(createNodeSettings(file, undefined, held).view(), 'a file of its own wins over what the profile held').toEqual({ lookupService: true, publishRelay: '', keepAnnounced: false })
  })

  it('tells the listeners of a change the person makes, once, and of nothing when the value is the one it was', () => {
    const settings = createNodeSettings(undefined)
    const heard: NodeSetting[] = []
    const stop = settings.onChange((setting) => { heard.push(setting) })
    settings.set('lookupService', false)
    settings.set('lookupService', false)
    settings.set('announce', false)
    stop()
    settings.set('announce', true)
    expect(heard).toEqual(['lookupService', 'announce'])
  })

  it('reads a file that is not its own, or holds a value it cannot take, as the defaults for that value', () => {
    expect(valuesOfFile(undefined)).toEqual({})
    expect(valuesOfFile('{ not json')).toEqual({})
    expect(valuesOfFile(JSON.stringify({ version: 2, values: { keepAnnounced: false } }))).toEqual({})
    expect(valuesOfFile(JSON.stringify({ version: 1, values: { keepAnnounced: false, publishRelay: 'nope', lookupService: 'x' } }))).toEqual({ keepAnnounced: false })
  })
})

describe('what an earlier version kept in the browser\'s settings', () => {
  it('moves a value the person set, once, and the browser forgets its copy only once the file holds it', () => {
    const file = memoryFile()
    const earlier = earlierOf({ [EARLIER_KEYS.publishRelay]: RELAY, [EARLIER_KEYS.keepAnnounced]: false })
    const settings = createNodeSettings(file)
    settings.carryEarlier(earlier)
    expect(settings.view()).toEqual({ lookupService: true, publishRelay: RELAY, keepAnnounced: false })
    expect(createNodeSettings(file).view()).toEqual(settings.view())
    expect(earlier.resets.sort()).toEqual([EARLIER_KEYS.keepAnnounced, EARLIER_KEYS.publishRelay].sort())
    settings.carryEarlier(earlier)
    expect(file.writes).toBe(1)
  })

  it('leaves a switch that was Off Off, and a default a default: nothing is turned on, and an earlier default is not written or reset', () => {
    const file = memoryFile()
    const earlier = earlierOf({ [EARLIER_KEYS.lookupService]: false, [EARLIER_KEYS.keepAnnounced]: true })
    const settings = createNodeSettings(file)
    settings.carryEarlier(earlier)
    expect(settings.lookupService()).toBe(false)
    expect(settings.keepAnnounced()).toBe(true)
    expect(earlier.resets).toEqual([EARLIER_KEYS.lookupService])
    expect(JSON.parse(file.text ?? '{}').values).toEqual({ lookupService: false })
  })

  it('writes nothing when everything stands at its default', () => {
    const file = memoryFile()
    const earlier = earlierOf({ [EARLIER_KEYS.lookupService]: true, [EARLIER_KEYS.publishRelay]: '', [EARLIER_KEYS.keepAnnounced]: true })
    createNodeSettings(file).carryEarlier(earlier)
    expect(file.writes).toBe(0)
    expect(earlier.resets).toEqual([])
  })

  it('never replaces a value the person set in the package, and never forgets the browser\'s copy of it', () => {
    const file = memoryFile(JSON.stringify({ version: 1, values: { keepAnnounced: true } }))
    const earlier = earlierOf({ [EARLIER_KEYS.keepAnnounced]: false })
    const settings = createNodeSettings(file)
    settings.carryEarlier(earlier)
    expect(settings.keepAnnounced()).toBe(true)
    expect(earlier.resets).toEqual([])
  })

  it('keeps the browser\'s copy and the package\'s defaults when the file cannot be written, so the next start tries again', () => {
    const file = memoryFile(undefined, true)
    const earlier = earlierOf({ [EARLIER_KEYS.lookupService]: false })
    const settings = createNodeSettings(file, () => {})
    settings.carryEarlier(earlier)
    expect(settings.lookupService()).toBe(true)
    expect(earlier.resets).toEqual([])
  })

  it('holds the earlier values for the run in a private session, writes nothing and forgets nothing', () => {
    const earlier = earlierOf({ [EARLIER_KEYS.lookupService]: false })
    const settings = createNodeSettings(undefined)
    settings.carryEarlier(earlier)
    expect(settings.lookupService()).toBe(false)
    expect(earlier.resets).toEqual([])
  })

  it('tells no listener of a carry: what moves from an earlier version starts and recycles nothing', () => {
    const settings = createNodeSettings(memoryFile())
    const heard: NodeSetting[] = []
    settings.onChange((setting) => { heard.push(setting) })
    settings.carryEarlier(earlierOf({ [EARLIER_KEYS.lookupService]: false, [EARLIER_KEYS.publishRelay]: RELAY }))
    expect(heard).toEqual([])
  })

  it('does not take an earlier value it could not have kept', () => {
    const earlier = earlierOf({ [EARLIER_KEYS.publishRelay]: 'not an address', [EARLIER_KEYS.lookupService]: 'no' })
    const settings = createNodeSettings(memoryFile())
    settings.carryEarlier(earlier)
    expect(settings.view()).toEqual(NODE_DEFAULTS)
    expect(earlier.resets).toEqual([])
  })
})
