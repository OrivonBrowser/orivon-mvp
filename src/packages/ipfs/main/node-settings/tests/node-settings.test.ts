import { describe, expect, it } from 'vitest'
import { NODE_DEFAULTS, acceptable, createNodeSettings, valuesOfFile } from '../node-settings.js'
import type { NodeSettingsFile } from '../node-settings.js'

const RELAY = '/dns4/relay.example.org/tcp/443/p2p/12D3KooWGzxzKZYveHXtpG6AsrUJBcWxHBFS2HsEoGTxrMLvKXtf'

function memoryFile (text?: string, failing = false): NodeSettingsFile & { text: string | undefined, writes: number } {
  const file = { text, writes: 0, read: () => file.text, write: (next: string) => { if (failing) return false; file.text = next; file.writes += 1; return true } }
  return file
}

describe('the node settings the package holds', () => {
  it('reads as the defaults until the person sets one: the lookup service on, no relay, published sites announced', () => {
    const settings = createNodeSettings(undefined)
    expect(settings.view()).toEqual(NODE_DEFAULTS)
    expect([settings.lookupService(), settings.publishRelay(), settings.view().keepAnnounced]).toEqual([true, '', true])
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

  it('reads a file that is not its own, or holds a value it cannot take, as the defaults for that value', () => {
    expect(valuesOfFile(undefined)).toEqual({})
    expect(valuesOfFile('{ not json')).toEqual({})
    expect(valuesOfFile(JSON.stringify({ version: 2, values: { keepAnnounced: false } }))).toEqual({})
    expect(valuesOfFile(JSON.stringify({ version: 1, values: { keepAnnounced: false, publishRelay: 'nope', lookupService: 'x' } }))).toEqual({ keepAnnounced: false })
  })
})
