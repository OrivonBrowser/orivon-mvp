// What the sheet over a tab says for a failure in a session that follows the computer's proxy: the bridge's reason for the host when it noted one, the
// plain failure when it did not, a front's word for a name it refused in a session that is on no front, and nothing else for such a session or for a failure that is not a tunnel's.

import { afterEach, describe, expect, it } from 'vitest'
import { REFUSAL_WORDS } from '../../name-relay/relay-failures.js'
import type { RefusalWord } from '../../name-relay/relay-failures.js'
import type { NameRefusalWord } from '../../name-refusals.js'
import { BRIDGE_SIGN_IN } from '../bridge-opener.js'
import { bridgeSentence, bridgeSheetWordFor, bridgeTitle, isBridgeSheetWord, setBridgeSheetSource } from '../bridge-sheet.js'

afterEach(() => { setBridgeSheetSource(undefined) })

const SESSION = {}
const OTHER = {}

function asked (noted: ReadonlyMap<string, RefusalWord | NameRefusalWord> = new Map()): string[] {
  const seen: string[] = []
  setBridgeSheetSource({
    reasonFor: (host, port) => { seen.push(`${host}:${String(port)}`); return noted.get(`${host}:${String(port)}`) },
    onBridge: (session) => session === SESSION
  })
  return seen
}

describe('why a session on the bridge failed to load a page', () => {
  it('is the word the bridge noted for the host and port, for either of Chromium\'s codes', () => {
    asked(new Map([['shop.example:443', 'unreachable'], ['shop.example:8443', 'refused']]))
    expect(bridgeSheetWordFor(SESSION, 'https://shop.example/page', -111)).toBe('unreachable')
    expect(bridgeSheetWordFor(SESSION, 'https://shop.example/', -130)).toBe('unreachable')
    expect(bridgeSheetWordFor(SESSION, 'https://shop.example:8443/', -111)).toBe('refused')
  })

  it('asks for the port a plain address leaves out, and for an IPv6 address without its brackets', () => {
    const seen = asked()
    bridgeSheetWordFor(SESSION, 'http://shop.example/', -130)
    bridgeSheetWordFor(SESSION, 'https://[2001:db8::1]/', -111)
    expect(seen).toEqual(['shop.example:80', '2001:db8::1:443'])
  })

  it('is `carry` when the bridge noted nothing for the host, so the failure is still not called a tunnel\'s', () => {
    asked()
    expect(bridgeSheetWordFor(SESSION, 'https://shop.example/', -111)).toBe('carry')
    expect(bridgeSheetWordFor(SESSION, 'not a url', -111)).toBe('carry')
  })

  it('is nothing for another code, and before a source is set', () => {
    expect(bridgeSheetWordFor(SESSION, 'https://shop.example/', -111)).toBeUndefined()
    const seen = asked(new Map([['shop.example:443', 'refused']]))
    expect(bridgeSheetWordFor(SESSION, 'https://shop.example/', -105)).toBeUndefined()
    expect(seen).toEqual([])
  })

  it('is, for a session that is on no front, only a front\'s word for a name it refused', () => {
    asked(new Map<string, RefusalWord | NameRefusalWord>([['shop.example:443', 'refused'], ['name.eth.:443', 'spelling']]))
    expect(bridgeSheetWordFor(OTHER, 'https://shop.example/', -111)).toBeUndefined()
    expect(bridgeSheetWordFor(OTHER, 'https://other.example/', -111)).toBeUndefined()
    expect(bridgeSheetWordFor(OTHER, 'https://name.eth./', -111)).toBe('spelling')
  })
})

describe('what the sheet says', () => {
  const WORDS = [...REFUSAL_WORDS, 'carry'] as const

  it('has a sentence for every word that names neither a site, an address nor a proxy, and never says the tunnel failed', () => {
    for (const word of WORDS) {
      const text = bridgeSentence(word)
      expect(text.length, word).toBeGreaterThan(20)
      expect(text, word).not.toMatch(/tunnel|Secure DNS|Look up site addresses|Settings/)
      expect(text, word).not.toMatch(/\d+\.\d+|:\d{2,}/)
    }
  })

  it('says the sign-in the way the bridge refuses with it, and titles it as what it is', () => {
    expect(bridgeSentence('sign-in')).toBe(BRIDGE_SIGN_IN)
    expect(bridgeTitle('sign-in')).toBe('Your proxy asks for a sign-in')
    expect(bridgeTitle('unreachable')).toBe('This site can\'t be reached')
  })

  it('knows its own words and no others', () => {
    for (const word of WORDS) expect(isBridgeSheetWord(word), word).toBe(true)
    for (const word of ['', 'tunnel', 3, null, undefined]) expect(isBridgeSheetWord(word), String(word)).toBe(false)
  })
})
