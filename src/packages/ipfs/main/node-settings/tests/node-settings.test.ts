import { describe, expect, it } from 'vitest'
import { EARLIER_SETTING_KEYS } from '../../../node-settings-file.js'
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

describe('what an earlier version kept in the browser\'s settings, until the page has told the value', () => {
  /** The browser's own settings file as the package reads it: what it holds by the key the earlier version wrote, and what it was asked for. */
  function browser (held: Record<string, unknown>): { readonly held: Record<string, unknown>, readonly asked: string[], readonly earlier: (key: string) => unknown } {
    const asked: string[] = []
    return { held, asked, earlier: (key) => { asked.push(key); return held[key] } }
  }

  it('reads a switch the person turned Off and the relay they named before the page has told anything, and writes nothing', () => {
    const file = memoryFile()
    const { earlier } = browser({ [EARLIER_SETTING_KEYS.lookupService]: false, [EARLIER_SETTING_KEYS.publishRelay]: RELAY })
    const settings = createNodeSettings(file, () => {}, undefined, earlier)
    expect(settings.lookupService()).toBe(false)
    expect(settings.publishRelay()).toBe(RELAY)
    expect(settings.view()).toEqual({ lookupService: false, publishRelay: RELAY, keepAnnounced: true })
    expect(file.writes, 'reading moves nothing').toBe(0)
  })

  it('reads the same in a run that keeps nothing: the values last for the run and the browser\'s copy is only read', () => {
    const { earlier, asked } = browser({ [EARLIER_SETTING_KEYS.lookupService]: false })
    const settings = createNodeSettings(undefined, () => {}, JSON.stringify({ version: 1, values: {} }), earlier)
    expect(settings.lookupService()).toBe(false)
    expect(asked.every((key) => key.startsWith('web3.ipfs'))).toBe(true)
  })

  it('reads no default the earlier version left, and no value it could not have kept', () => {
    const { earlier } = browser({ [EARLIER_SETTING_KEYS.lookupService]: true, [EARLIER_SETTING_KEYS.publishRelay]: 'not an address', [EARLIER_SETTING_KEYS.keepAnnounced]: 'no' })
    expect(createNodeSettings(memoryFile(), () => {}, undefined, earlier).view()).toEqual(NODE_DEFAULTS)
  })

  it('never reads over a value the package holds, even one that is a default', () => {
    const file = memoryFile(JSON.stringify({ version: 1, values: { lookupService: true } }))
    const { earlier, asked } = browser({ [EARLIER_SETTING_KEYS.lookupService]: false })
    expect(createNodeSettings(file, () => {}, undefined, earlier).lookupService()).toBe(true)
    expect(asked, 'the browser\'s copy of a value the package holds is not even looked at').toEqual([])
  })

  it('is the page\'s word from the moment it tells the value: the earlier copy is read no more, and the package keeps what the page said', () => {
    const file = memoryFile()
    const { earlier, held } = browser({ [EARLIER_SETTING_KEYS.lookupService]: false, [EARLIER_SETTING_KEYS.publishRelay]: RELAY })
    const settings = createNodeSettings(file, () => {}, undefined, earlier)
    expect(settings.lookupService()).toBe(false)
    expect(settings.set('lookupService', false)).toBe(true)
    expect(JSON.parse(file.text ?? '{}').values, 'what the page held is kept in the file, as the earlier Off no longer stands for it').toEqual({ lookupService: false })
    // The browser lets go of its copy once the page holds the value; the relay was not told yet and still reads as it was.
    delete held[EARLIER_SETTING_KEYS.lookupService]
    expect(settings.lookupService()).toBe(false)
    expect(settings.publishRelay()).toBe(RELAY)
    expect(settings.set('relay', '')).toBe(true)
    expect(settings.publishRelay(), 'a page that holds no relay says so, and the earlier one is not read again').toBe('')
    held[EARLIER_SETTING_KEYS.publishRelay] = RELAY
    expect(settings.publishRelay()).toBe('')
  })

  it('keeps an earlier value it has seen when the browser lets go of it before the page tells, and reads a value the browser\'s file held only later', () => {
    const { earlier, held } = browser({})
    const settings = createNodeSettings(memoryFile(), () => {}, undefined, earlier)
    expect(settings.lookupService(), 'the browser\'s file is not read yet').toBe(true)
    held[EARLIER_SETTING_KEYS.lookupService] = false
    expect(settings.lookupService()).toBe(false)
    delete held[EARLIER_SETTING_KEYS.lookupService]
    expect(settings.lookupService(), 'the page holds the value by now and tells it a moment after the browser let go of its copy').toBe(false)
  })

  it('reads the default after the page tells it: a page that could not keep the earlier value says the default, and the browser offers the value again at the next start', () => {
    const { earlier } = browser({ [EARLIER_SETTING_KEYS.lookupService]: false })
    const settings = createNodeSettings(memoryFile(), () => {}, undefined, earlier)
    expect(settings.set('lookupService', true)).toBe(true)
    expect(settings.lookupService()).toBe(true)
  })
})
