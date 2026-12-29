// What the sheet over a tab says for a failure in a session that follows the computer's proxy: the bridge's reason for the host when it noted one, the
// plain failure when it did not, a front's word for a name it refused in a session that is on no front, and nothing else for such a session or for a failure that is not a tunnel's.

import { afterEach, describe, expect, it } from 'vitest'
import { REFUSAL_WORDS } from '../../name-relay/relay-failures.js'
import type { RefusalWord } from '../../name-relay/relay-failures.js'
import type { NameRefusalWord } from '../../name-refusals.js'
import { SITE_REFUSAL_WORDS, siteRefusalSentence } from '../../site-refusals.js'
import type { SiteRefusalWord } from '../../site-refusals.js'
import { BRIDGE_SIGN_IN } from '../bridge-opener.js'
import { bridgeSentence, bridgeSheetWordFor, bridgeTitle, isBridgeSheetWord, setBridgeSheetSource } from '../bridge-sheet.js'

afterEach(() => { setBridgeSheetSource(undefined) })

const SESSION = {}
const OTHER = {}

function asked (noted: ReadonlyMap<string, RefusalWord | NameRefusalWord | SiteRefusalWord> = new Map()): string[] {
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

  it('is a front\'s word for a name too when the browser itself cancelled the request after the front refused it, and nothing when no word was noted', () => {
    asked(new Map([['name.eth.:443', 'spelling']]))
    expect(bridgeSheetWordFor(OTHER, 'https://name.eth./', -20)).toBe('spelling')
    expect(bridgeSheetWordFor(OTHER, 'https://closed.example/', -20)).toBeUndefined()
    expect(bridgeSheetWordFor(SESSION, 'https://unnoted.example/', -20)).toBeUndefined()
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

  it('is, for a session that is on no front, the word for a site the proxy of its tunnel could not connect to', () => {
    asked(new Map<string, RefusalWord | NameRefusalWord | SiteRefusalWord>([['closed.example:443', 'site-refused'], ['far.example:8443', 'site-unreachable']]))
    expect(bridgeSheetWordFor(OTHER, 'https://closed.example/', -111)).toBe('site-refused')
    expect(bridgeSheetWordFor(OTHER, 'https://far.example:8443/', -130)).toBe('site-unreachable')
    expect(bridgeSheetWordFor(OTHER, 'https://far.example/', -111), 'the port the proxy was asked for').toBeUndefined()
    expect(bridgeSheetWordFor(OTHER, 'https://closed.example/', -105), 'a failure that is not a tunnel\'s').toBeUndefined()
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

  it('titles a site the proxy could not connect to as a site that cannot be reached, with the words of the site\'s refusal', () => {
    for (const word of SITE_REFUSAL_WORDS) {
      expect(bridgeTitle(word), word).toBe('This site can\'t be reached')
      expect(bridgeSentence(word), word).toBe(siteRefusalSentence(word))
    }
  })

  it('knows its own words and no others', () => {
    for (const word of [...WORDS, ...SITE_REFUSAL_WORDS]) expect(isBridgeSheetWord(word), word).toBe(true)
    for (const word of ['', 'tunnel', 3, null, undefined]) expect(isBridgeSheetWord(word), String(word)).toBe(false)
  })
})
