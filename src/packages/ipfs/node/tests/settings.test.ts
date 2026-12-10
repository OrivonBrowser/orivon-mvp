import { describe, expect, it } from 'vitest'
import { EARLIER_SETTING_KEYS } from '../../node-settings-file.js'
import { NODE_DEFAULTS } from '../../node-values.js'
import { SETTINGS_KEY, createNodeSettingsStore } from '../settings.js'

/** A storage in memory that can be told to refuse a write. */
function storage (initial?: string): { getItem: (key: string) => string | null, setItem: (key: string, value: string) => void, held: Map<string, string>, refuse: () => void } {
  const held = new Map<string, string>(initial === undefined ? [] : [[SETTINGS_KEY, initial]])
  let refusing = false
  return { held, refuse: () => { refusing = true }, getItem: (key) => held.get(key) ?? null, setItem: (key, value) => { if (refusing) throw new Error('storage is full'); held.set(key, value) } }
}

const RELAY = '/dns4/relay.example.org/tcp/443/p2p/12D3KooWGXrEXCFU3zkoPcdP29ZYFzVMPBBGo8LpNJuo9r3wCqEq'
const earlier = (values: Record<string, unknown>): string => JSON.stringify({ version: 1, values })

describe('the node\'s settings kept in the page\'s storage', () => {
  it('reads as the defaults while nothing has been set', () => {
    expect(createNodeSettingsStore(storage()).view()).toEqual(NODE_DEFAULTS)
  })

  it('keeps a value the setting takes, and reads it back with the others as they were', () => {
    const store = createNodeSettingsStore(storage())
    expect(store.set('lookupService', false)).toBe(true)
    expect(store.set('relay', RELAY)).toBe(true)
    expect(store.set('announce', false)).toBe(true)
    expect(store.view()).toEqual({ lookupService: false, publishRelay: RELAY, keepAnnounced: false })
  })

  it('refuses a value the setting does not take, and keeps what it held', () => {
    const store = createNodeSettingsStore(storage())
    expect(store.set('lookupService', 'yes')).toBe(false)
    expect(store.set('announce', undefined)).toBe(false)
    expect(store.set('relay', 'not an address')).toBe(false)
    expect(store.set('relay', 'x'.repeat(600))).toBe(false)
    expect(store.view()).toEqual(NODE_DEFAULTS)
  })

  it('says so when the storage refuses the write, and keeps reading what it held', () => {
    const held = storage()
    const store = createNodeSettingsStore(held)
    expect(store.set('announce', false)).toBe(true)
    held.refuse()
    expect(store.set('announce', true)).toBe(false)
    expect(store.view().keepAnnounced).toBe(false)
  })

  it('reads a stored text that is not its own as the defaults', () => {
    expect(createNodeSettingsStore(storage('not json')).view()).toEqual(NODE_DEFAULTS)
    expect(createNodeSettingsStore(storage(earlier({ lookupService: 'maybe' }).replace('"version":1', '"version":9'))).view()).toEqual(NODE_DEFAULTS)
  })

  it('takes the values an earlier file held for every value the person has not set here', () => {
    const store = createNodeSettingsStore(storage())
    expect(store.take(earlier({ lookupService: false, keepAnnounced: false }))).toBe(true)
    expect(store.view()).toEqual({ lookupService: false, publishRelay: '', keepAnnounced: false })
  })

  it('never replaces a value the person set here with the earlier file\'s', () => {
    const store = createNodeSettingsStore(storage())
    expect(store.set('lookupService', true)).toBe(true)
    expect(store.take(earlier({ lookupService: false, keepAnnounced: false }))).toBe(true)
    expect(store.view()).toEqual({ lookupService: true, publishRelay: '', keepAnnounced: false })
  })

  it('takes nothing from a text that holds no value, and says it did not fail', () => {
    const held = storage()
    const store = createNodeSettingsStore(held)
    expect(store.take('garbage')).toBe(true)
    expect(store.take(earlier({ lookupService: 'x', publishRelay: 5 }))).toBe(true)
    expect(held.held.size).toBe(0)
  })

  it('says it did not take the values when the storage refuses them', () => {
    const held = storage()
    held.refuse()
    expect(createNodeSettingsStore(held).take(earlier({ keepAnnounced: false }))).toBe(false)
  })

  describe('the settings an earlier version kept in the browser\'s own file', () => {
    /** What the browser lends: the JSON text of each value under the key the earlier version wrote. */
    const lent = (values: Partial<Record<keyof typeof EARLIER_SETTING_KEYS, unknown>>): Record<string, string> => Object.fromEntries(Object.entries(values).map(([key, value]) => [EARLIER_SETTING_KEYS[key as keyof typeof EARLIER_SETTING_KEYS], JSON.stringify(value)]))

    it('takes each value the person changed, for every value the page holds none of', () => {
      const store = createNodeSettingsStore(storage())
      expect(store.takeEarlier(lent({ publishRelay: RELAY, keepAnnounced: false, lookupService: false }))).toBe(true)
      expect(store.view()).toEqual({ lookupService: false, publishRelay: RELAY, keepAnnounced: false })
    })

    it('never replaces a value the page holds, even one the person set back to its default', () => {
      const store = createNodeSettingsStore(storage())
      expect(store.set('announce', true)).toBe(true)
      expect(store.set('relay', RELAY)).toBe(true)
      expect(store.takeEarlier(lent({ keepAnnounced: false, publishRelay: '', lookupService: false }))).toBe(true)
      expect(store.view()).toEqual({ lookupService: false, publishRelay: RELAY, keepAnnounced: true })
    })

    it('lets the profile\'s own file win over the browser\'s copy when both are taken, in that order', () => {
      const store = createNodeSettingsStore(storage())
      expect(store.take(earlier({ keepAnnounced: false }))).toBe(true)
      expect(store.takeEarlier(lent({ keepAnnounced: true, lookupService: false }))).toBe(true)
      expect(store.view()).toEqual({ lookupService: false, publishRelay: '', keepAnnounced: false })
    })

    it('carries no default, and takes nothing it could not have kept: a text that is no value, a relay that is no address, a switch that is no boolean', () => {
      const held = storage()
      const store = createNodeSettingsStore(held)
      expect(store.takeEarlier(lent({ lookupService: true, publishRelay: '', keepAnnounced: true }))).toBe(true)
      expect(store.takeEarlier(lent({ publishRelay: 'not an address', lookupService: 'no', keepAnnounced: 3 }))).toBe(true)
      expect(store.takeEarlier({ [EARLIER_SETTING_KEYS.lookupService]: 'not json', [EARLIER_SETTING_KEYS.openPort]: 'false' })).toBe(true)
      expect(held.held.size).toBe(0)
    })

    it('says it did not take them when the storage refuses, so the browser keeps its copy', () => {
      const held = storage()
      held.refuse()
      expect(createNodeSettingsStore(held).takeEarlier(lent({ keepAnnounced: false }))).toBe(false)
    })
  })
})
