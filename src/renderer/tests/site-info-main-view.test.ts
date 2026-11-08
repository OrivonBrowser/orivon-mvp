import { describe, expect, it } from 'vitest'
import type { SiteTrust } from '../../main/browsing/site-trust.js'
import { providerNameShown } from '../../trust/provider-name.js'
import { NO_MIX } from '../../trust/score-mix.js'
import type { Mix } from '../../trust/score-mix.js'
import { connectionLabel, showsCertificate, trustGlance, warningGlance } from '../site-info/main-view.js'

// The words and the rows the popover's main page decides; the DOM is covered by the end-to-end specs that open the popover.

const trustOf = (connection: SiteTrust['connection']): SiteTrust => ({ connection }) as unknown as SiteTrust

describe('connectionLabel', () => {
  it('reads secure, cached and not secure', () => {
    expect(connectionLabel('secure', true)).toBe('Connection is secure')
    expect(connectionLabel('cached', true)).toBe('Running from local cache, pinned')
    expect(connectionLabel('insecure', false)).toBe('Connection is not secure')
  })

  it('says why a page at an https origin is not secure: it came over plain HTTP', () => {
    expect(connectionLabel('insecure', true)).toBe('Connection is not secure: this page came over plain HTTP')
  })
})

describe('showsCertificate', () => {
  it('shows it for a page that came over https, before the trust has arrived and for an app run from its cache', () => {
    expect(showsCertificate('https://site.eth', trustOf('secure'))).toBe(true)
    expect(showsCertificate('https://site.eth', null)).toBe(true)
    expect(showsCertificate('https://site.eth', trustOf('cached'))).toBe(true)
  })

  it('hides it for a page served over plain HTTP under an https name: the certificate would be Orivon\'s, not the server\'s', () => {
    expect(showsCertificate('https://shop.eth', trustOf('insecure'))).toBe(false)
  })

  it('has none for an origin that is not https', () => {
    expect(showsCertificate('http://127.0.0.1:8875', trustOf('insecure'))).toBe(false)
    expect(showsCertificate('http://127.0.0.1:8875', null)).toBe(false)
  })
})

describe('trustGlance: the line under the connection row', () => {
  const NAMES = ['Attila', 'Kann', 'Mira']

  /** A page `names[0]` judged at `level`, with the other providers having judged `others` (a level each, in order). */
  function judgedBy (level: number, others: readonly number[], extra: Partial<SiteTrust> = {}): SiteTrust {
    const mix: Mix = {
      ...NO_MIX,
      shown: { level, by: NAMES[0] as string },
      agreeing: others.flatMap((other, index) => other === level ? [NAMES[index + 1] as string] : []),
      disagreeing: others.flatMap((other, index) => other === level ? [] : [{ by: NAMES[index + 1] as string, level: other }])
    }
    return {
      levelOverride: undefined, deliveryOverride: undefined, judgedShown: true, displayedLevel: level, displayedDelivery: 2, ddoc: { status: 'verified' }, mix,
      judged: { status: 'judged', provider: { name: NAMES[0] as string, address: 'https://a.example/score' } }, ...extra
    } as unknown as SiteTrust
  }
  const text = (trust: SiteTrust | null): string => trustGlance(trust).map((part) => part.text).join('')
  const amber = (trust: SiteTrust | null): string[] => trustGlance(trust).filter((part) => part.amber === true).map((part) => part.text)

  it('is only the title before the trust has arrived', () => {
    expect(text(null)).toBe('Web3 Score')
  })

  it('names the one provider that judged the page', () => {
    expect(text(judgedBy(4, []))).toBe('Web3 Score · Website L4 (judged by Attila) · Delivery D2 · Connections ?')
    expect(amber(judgedBy(4, []))).toEqual([])
  })

  it('names the provider shown and counts those that agree, for two and three providers', () => {
    expect(text(judgedBy(4, [4]))).toBe('Web3 Score · Website L4 · Attila (+1 agrees) · Delivery D2 · Connections ?')
    expect(text(judgedBy(4, [4, 4]))).toBe('Web3 Score · Website L4 · Attila (+2 agree) · Delivery D2 · Connections ?')
    expect(amber(judgedBy(4, [4, 4]))).toEqual([])
  })

  it('says in amber how many of those that judged say another level', () => {
    expect(text(judgedBy(4, [2]))).toBe('Web3 Score · Website L4 · 1 of 2 says L2 · Delivery D2 · Connections ?')
    expect(text(judgedBy(4, [4, 2]))).toBe('Web3 Score · Website L4 · 1 of 3 says L2 · Delivery D2 · Connections ?')
    expect(amber(judgedBy(4, [4, 2]))).toEqual(['1 of 3 says L2'])
  })

  it('cuts a long provider name to the header\'s room', () => {
    const trust = judgedBy(4, [], { judged: { status: 'judged', provider: { name: 'The Very Long Provider Name', address: 'x' } } } as unknown as Partial<SiteTrust>)
    expect(text(trust)).toBe('Web3 Score · Website L4 (judged by The Very Long P…) · Delivery D2 · Connections ?')
  })

  it('reads a name padded with characters that draw as nothing as the spelled characters it holds, never as a name cut to its first word', () => {
    const named = (name: string): SiteTrust => judgedBy(4, [], { judged: { status: 'judged', provider: { name, address: 'x' } } } as unknown as Partial<SiteTrust>)
    for (const pad of ['\ufe00', '\u2800', '\u180b', '\u{e0100}']) {
      const line = text(named(`Att${pad.repeat(34)}Evil`))
      expect(line).not.toContain(pad)
      expect(line).toMatch(/^Web3 Score \u00b7 Website L4 \(judged by Att\\u\{[0-9a-f]+\}/)
    }
  })

  it('keeps the qualifier of a provider that names itself like another, whole at the cut, whatever its name is padded with', () => {
    const named = (name: string): SiteTrust => judgedBy(4, [], { judged: { status: 'judged', provider: { name, address: 'x' } } } as unknown as Partial<SiteTrust> )
    const padded = providerNameShown(`Attila${'\u2800'.repeat(34)}Evil Labs`, ['Attila'])
    expect(text(named(padded))).toMatch(/\(judged by [^)]*\u2026 \(self-named\)\)/)
    expect(text(named(providerNameShown('Attila', ['Attila'])))).toContain('(judged by Attila (self-named))')
  })

  it('names no provider for a level that is not one a provider judged, only how many say another level', () => {
    expect(text(judgedBy(2, [4], { judgedShown: false }))).toBe('Web3 Score · Website L2 · 1 of 2 says L4 · Delivery D2 · Connections ?')
    expect(amber(judgedBy(2, [4], { judgedShown: false }))).toEqual(['1 of 2 says L4'])
    expect(text(judgedBy(2, [2], { judgedShown: false }))).toBe('Web3 Score · Website L2 · Delivery D2 · Connections ?')
    expect(text(judgedBy(4, [2], { judgedShown: false, displayedLevel: 2 }))).toBe('Web3 Score · Website L2 · Delivery D2 · Connections ?')
  })

  it('keeps naming a developer override and developer mode, after the rest', () => {
    expect(text(judgedBy(4, [2], { levelOverride: 4 }))).toBe('Web3 Score · Website L4 · 1 of 2 says L2 · Delivery D2 · Connections ? (developer override)')
    expect(text(judgedBy(3, [], { ddoc: { status: 'local-dev' } } as unknown as Partial<SiteTrust>))).toBe('Web3 Score · Website L3 (judged by Attila) · Delivery D2 · Connections ? (developer mode)')
  })
})

describe('warningGlance: the red line under the glance', () => {
  const warned = (...warnings: Mix['warnings']): SiteTrust => ({ mix: { ...NO_MIX, warnings } }) as unknown as SiteTrust

  it('is absent before the trust has arrived and while no provider warns', () => {
    expect(warningGlance(null)).toBeUndefined()
    expect(warningGlance(warned())).toBeUndefined()
  })

  it('names the provider and the kind', () => {
    expect(warningGlance(warned({ by: 'Attila', kind: 'phishing' }))).toBe('Warning from Attila: phishing')
  })

  it('writes a name padded with characters that draw as nothing as what they are, and keeps the qualifier of a self-named provider whole', () => {
    const line = warningGlance(warned({ by: `Attila${'\ufe00'.repeat(34)}Evil`, kind: 'phishing' })) ?? ''
    expect(line).not.toContain('\ufe00')
    expect(line).toMatch(/^Warning from Attila\\u\{fe00\}/)
    expect(warningGlance(warned({ by: providerNameShown('Attila', ['Attila']), kind: 'phishing' }))).toBe('Warning from Attila (self-named): phishing')
  })

  it('counts the warnings after the first, and cuts a long provider name to the header\'s room', () => {
    expect(warningGlance(warned({ by: 'Attila', kind: 'phishing' }, { by: 'Kann', kind: 'drainer' }))).toBe('Warning from Attila: phishing (+1 more)')
    expect(warningGlance(warned({ by: 'A provider with a long name', kind: 'malware' }))).toBe('Warning from A provider with…: malware')
  })
})
