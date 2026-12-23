import { describe, expect, it } from 'vitest'
import { createBuiltinDecoders } from '../../../../main/standards/builtin-decoders.js'

import { ethPayload } from '../../sign-payloads/eth.js'
import { decodeEth } from '../eth-decoder.js'
import { MAX_SIGN_IN_LINE } from '../eth-facts.js'
import { MAX_MESSAGE_BYTES } from '../../sign-payloads/eth.js'
import type { EthReading } from '../eth-facts.js'
import { LONG_STATEMENT, MAX_RESOURCES, parseSignIn, SIGN_IN_BOUNDS, signInReading, signInUriIsOnDomain } from '../eth-siwe.js'
import type { SignIn } from '../eth-siwe.js'

/** The reader under the bounds the browser holds a decoder's line to. */
const bounded = createBuiltinDecoders()
bounded.register('eth', decodeEth, MAX_SIGN_IN_LINE)

const ADDRESS = '0x1111111111111111111111111111111111111111'
const TOO_LONG = 'Part of it is too long to show in full'
const OTHER_SITE = 'The address it is for is not on the site it names'
const PERMISSIONS = 'It also gives the site permissions to act for you'

interface Parts {
  readonly scheme?: string
  readonly domain?: string
  readonly statement?: string | null
  readonly uri?: string
  readonly requestId?: string
  readonly notBefore?: string
  readonly resources?: readonly string[]
}

function signInText (parts: Parts = {}): string {
  const { scheme, domain = 'app.example', statement = 'Sign in to Example.', uri = 'https://app.example/login', requestId, notBefore, resources = [] } = parts
  return [
    `${scheme === undefined ? '' : `${scheme}://`}${domain} wants you to sign in with your Ethereum account:`,
    ADDRESS, '',
    ...(statement === null ? [''] : [statement, '']),
    `URI: ${uri}`, 'Version: 1', 'Chain ID: 1', 'Nonce: 32891756', 'Issued At: 2026-01-01T00:00:00.000Z',
    ...(notBefore === undefined ? [] : [`Not Before: ${notBefore}`]),
    ...(requestId === undefined ? [] : [`Request ID: ${requestId}`]),
    ...(resources.length === 0 ? [] : ['Resources:', ...resources.map((resource) => `- ${resource}`)])
  ].join('\n')
}

function signInOf (parts?: Parts): SignIn {
  const signIn = parseSignIn(signInText(parts))
  expect(signIn, 'the text is a sign-in').not.toBeNull()
  return signIn as SignIn
}

const readingOf = (parts?: Parts): EthReading => signInReading(signInOf(parts))
const valueOf = (reading: EthReading, label: string): string | undefined => reading.rows.find((row) => row.label === label)?.value
const labelsOf = (reading: EthReading): string[] => reading.rows.map((row) => row.label)
const payloadOf = (parts?: Parts): Uint8Array => ethPayload('eth-personal-message', new TextEncoder().encode(signInText(parts)))

/** A statement of about `length` characters whose last clause hands a key to the site. */
function longStatement (length: number): string {
  const grant = ' I also give 0xAbCd1234 full control of this account.'
  return 'I accept the terms of this service. '.repeat(Math.ceil(length / 36)).slice(0, length - grant.length) + grant
}

describe('the statement of a sign-in', () => {
  it('is shown whole, with the clause at its end that gives a key away', () => {
    const statement = longStatement(600)
    expect(statement).toHaveLength(600)
    const value = valueOf(readingOf({ statement }), 'Statement')
    expect(value).toBe(`"${statement}"`)
    expect(value).toContain('full control of this account."')
    expect(value).not.toContain('...')
  })

  it('is shown whole up to the longest the sheet promises, with only the length said', () => {
    const statement = longStatement(SIGN_IN_BOUNDS.statement)
    const reading = readingOf({ statement })
    expect(valueOf(reading, 'Statement')).toBe(`"${statement}"`)
    expect(reading.warnings).toEqual([`The statement is ${(SIGN_IN_BOUNDS.statement - 1).toString()} characters: read it to the end`])
    expect(reading.severe).toBeUndefined()
  })

  it('is cut past that bound with the cut shown, and the request says it was not shown whole and is rated at the top', () => {
    const reading = readingOf({ statement: longStatement(SIGN_IN_BOUNDS.statement + 1) })
    expect(valueOf(reading, 'Statement')).toMatch(/\.\.\."$/)
    expect(reading.warnings).toContain(TOO_LONG)
    expect(reading.severe).toBe(true)
  })

  it('spells out a control character and a right-to-left override, so the text cannot reorder or hide', () => {
    const value = valueOf(readingOf({ statement: 'Sign in \u202e.elpmaxe\u200b ok' }), 'Statement') ?? ''
    expect(value).toContain('\\u{202e}')
    expect(value).toContain('\\u{200b}')
    expect(value).not.toMatch(/[\p{Cc}\p{Cf}]/u)
  })

  it('has no row when the message has no statement', () => {
    expect(labelsOf(readingOf({ statement: null }))).not.toContain('Statement')
  })
})

describe('a statement longer than a person reads at a glance', () => {
  const lengthWarning = (drawn: number): string => `The statement is ${drawn.toString()} characters: read it to the end`

  it('is left alone up to the limit and named, with its length and the rating that asks for two presses, past it', () => {
    const at = readingOf({ statement: 'a'.repeat(LONG_STATEMENT) })
    expect(at.warnings).toEqual([])
    expect(at.longStatement).toBeUndefined()
    const past = readingOf({ statement: 'a'.repeat(LONG_STATEMENT + 1) })
    expect(past.warnings).toEqual([lengthWarning(LONG_STATEMENT + 1)])
    expect(past.longStatement).toBe(true)
    expect(past.severe).toBeUndefined()
  })

  it('counts the characters that are drawn: a character spelled out takes the characters of its spelling', () => {
    const tabs = Math.floor(LONG_STATEMENT / 5)
    expect(readingOf({ statement: '\t'.repeat(tabs) }).longStatement).toBeUndefined()
    const reading = readingOf({ statement: '\t'.repeat(tabs + 1) })
    expect(reading.longStatement).toBe(true)
    expect(reading.warnings).toEqual([lengthWarning(5 * (tabs + 1))])
  })

  it('counts a run of white space as the one space the sheet draws', () => {
    const reading = readingOf({ statement: `I accept.${' '.repeat(2000)}Thanks.` })
    expect(reading.longStatement).toBeUndefined()
    expect(reading.warnings).toEqual([])
  })

  it('counts a run of combining marks as the three the sheet draws', () => {
    const reading = readingOf({ statement: `Sign in to the shop.${'\u0301'.repeat(600)}` })
    expect(reading.longStatement).toBeUndefined()
    expect(reading.warnings).toEqual([])
  })

  it('does not let padding that draws as a blank hide the clause after it: each such character is spelled out and counted', () => {
    for (const blank of ['\u2800', '\u3164', '\u115f', '\u1160', '\uffa0', '\u034f', '\ufe0f', '\ue000', '\uffff']) {
      const statement = `Sign in to the shop.${blank.repeat(600)} I also give 0xAbCd1234 full control of this account.`
      const value = valueOf(readingOf({ statement }), 'Statement') ?? ''
      const spelled = `\\u{${(blank.codePointAt(0) ?? 0).toString(16)}}`
      expect(value, `U+${(blank.codePointAt(0) ?? 0).toString(16)}`).toContain(spelled.repeat(600))
      expect(value).not.toContain(blank)
      expect(value.endsWith('full control of this account."')).toBe(true)
      const reading = readingOf({ statement })
      expect(reading.longStatement, `U+${(blank.codePointAt(0) ?? 0).toString(16)}`).toBe(true)
      expect(reading.warnings[0]).toMatch(/^The statement is \d+ characters: read it to the end$/)
    }
  })

  it('has a chip that fits the room a chip has, whatever the length', () => {
    const longest = readingOf({ statement: '\t'.repeat(65_000) })
    expect(longest.warnings[0]?.length).toBeLessThanOrEqual(60)
  })

  it('is said once when a part is also cut, by the warning that something was cut', () => {
    const reading = readingOf({ statement: 'a'.repeat(SIGN_IN_BOUNDS.statement + 1) })
    expect(reading.warnings).toEqual([TOO_LONG])
    expect(reading.severe).toBe(true)
  })

  it('is told first, ahead of the warnings about the address and the permissions it gives', () => {
    const reading = readingOf({ statement: 'a'.repeat(LONG_STATEMENT + 1), uri: 'https://other.example/', resources: ['urn:recap:eyJhdHQiOnt9fQ'] })
    expect(reading.warnings).toEqual([lengthWarning(LONG_STATEMENT + 1), OTHER_SITE, PERMISSIONS])
  })
})

describe('the address a sign-in is for', () => {
  it('has a URI row with the message\'s URI, quoted', () => {
    expect(valueOf(readingOf({ uri: 'https://app.example/login?next=%2Fhome' }), 'URI')).toBe('"https://app.example/login?next=%2Fhome"')
  })

  it('is on the site the message names when the host is the same, whatever the path, case or query', () => {
    for (const uri of ['https://app.example', 'https://APP.example/a/b?c=d#e', 'http://app.example/']) {
      expect(signInUriIsOnDomain(signInOf({ uri })), uri).toBe(true)
      expect(readingOf({ uri }).warnings, uri).toEqual([])
    }
    expect(signInUriIsOnDomain(signInOf({ domain: 'localhost:3000', uri: 'http://localhost:3000/login' }))).toBe(true)
  })

  it('warns when the URI is on another site than the message names, or on none', () => {
    for (const uri of ['https://evil.example/login', 'https://app.example.evil.example/', 'https://app.example:8443/', 'https://api.app.example/', 'https://app.example@evil.example/', 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK', 'urn:uuid:6e8bc430-9c3a-11d9-9669-0800200c9a66', 'mailto:me@app.example', 'ipfs://app.example/', 'ftp://app.example/', 'https:app.example', 'https://app.example/a b', 'https://app.example\\@evil.example/', 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi']) {
      expect(signInUriIsOnDomain(signInOf({ uri })), uri).toBe(false)
      expect(readingOf({ uri }).warnings, uri).toEqual([OTHER_SITE])
    }
  })

  it('warns when the message names a scheme the URI does not use', () => {
    expect(readingOf({ scheme: 'https', uri: 'http://app.example/' }).warnings).toEqual([OTHER_SITE])
    expect(readingOf({ scheme: 'https', uri: 'https://app.example/' }).warnings).toEqual([])
  })

  it('is shown whole up to its bound, and past it is cut, said so and rated at the top', () => {
    const fits = `https://app.example/${'a'.repeat(SIGN_IN_BOUNDS.uri - 'https://app.example/'.length)}`
    expect(valueOf(readingOf({ uri: fits }), 'URI')).toBe(`"${fits}"`)
    const past = readingOf({ uri: `${fits}a` })
    expect(valueOf(past, 'URI')).toMatch(/\.\.\."$/)
    expect(past.warnings).toContain(TOO_LONG)
    expect(past.severe).toBe(true)
  })
})

describe('the resources of a sign-in', () => {
  it('lists each of three, whole and in order, one to a row', () => {
    const resources = ['https://api.other.example/v1/files', 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', 'urn:recap:eyJhdHQiOnt9fQ']
    const reading = readingOf({ resources })
    expect(reading.rows.filter((row) => row.label.startsWith('Resource'))).toEqual([
      { label: 'Resource 1', value: `"${resources[0] as string}"` },
      { label: 'Resource 2', value: `"${resources[1] as string}"` },
      { label: 'Resource 3', value: `"${resources[2] as string}"` }
    ])
  })

  it('names one resource plainly, with no number', () => {
    expect(labelsOf(readingOf({ resources: ['https://api.example/'] }))).toContain('Resource')
  })

  it('keeps the warning that a recap gives permissions to act, whichever resource carries it', () => {
    expect(readingOf({ resources: ['urn:recap:eyJhdHQiOnt9fQ'] }).warnings).toContain(PERMISSIONS)
    expect(readingOf({ resources: ['https://a.example/', 'urn:recap:eyJhdHQiOnt9fQ'] }).warnings).toContain(PERMISSIONS)
    expect(readingOf({ resources: ['https://a.example/'] }).warnings).toEqual([])
  })

  it('keeps that warning when the scheme and the namespace are written in capitals, which a URN allows', () => {
    for (const recap of ['URN:RECAP:eyJhdHQiOnt9fQ', 'Urn:Recap:eyJhdHQiOnt9fQ']) expect(readingOf({ resources: [recap] }).warnings, recap).toContain(PERMISSIONS)
  })

  it('is cut past its bound with the cut shown, said so and rated at the top', () => {
    const reading = readingOf({ resources: ['https://a.example/', `urn:recap:${'A'.repeat(SIGN_IN_BOUNDS.resource)}`] })
    expect(valueOf(reading, 'Resource 1')).toBe('"https://a.example/"')
    expect(valueOf(reading, 'Resource 2')).toMatch(/\.\.\."$/)
    expect(reading.warnings).toContain(TOO_LONG)
    expect(reading.severe).toBe(true)
  })

  it('names every resource of the most a message may carry, each whole', () => {
    const resources = Array.from({ length: MAX_RESOURCES }, (_, at) => `https://r${at.toString()}.example/${'p'.repeat(900)}`)
    const reading = readingOf({ resources })
    expect(reading.rows.filter((row) => row.label.startsWith('Resource'))).toHaveLength(MAX_RESOURCES)
    expect(valueOf(reading, `Resource ${MAX_RESOURCES.toString()}`)).toBe(`"${resources[MAX_RESOURCES - 1] as string}"`)
    expect(reading.severe).toBeUndefined()
  })

  it('is not a sign-in at all past the most the parser allows', () => {
    expect(parseSignIn(signInText({ resources: Array.from({ length: MAX_RESOURCES + 1 }, (_, at) => `https://r${at.toString()}.example/`) }))).toBeNull()
  })
})

describe('the other things a sign-in signs', () => {
  it('shows when a signature only becomes valid, and nothing when it has no such time', () => {
    expect(valueOf(readingOf({ notBefore: '2031-01-01T00:00:00.000Z' }), 'Valid from')).toBe('2031-01-01T00:00:00.000Z')
    expect(labelsOf(readingOf())).not.toContain('Valid from')
  })

  it('shows the site whole up to its bound and the request id', () => {
    const reading = readingOf({ scheme: 'https', domain: 'app.example', requestId: 'grant-key-7' })
    expect(valueOf(reading, 'Site')).toBe('"https://app.example"')
    expect(valueOf(reading, 'Request ID')).toBe('"grant-key-7"')
    expect(labelsOf(readingOf())).not.toContain('Request ID')
  })

  it('cuts a request id past its bound, says so and rates the request at the top', () => {
    const reading = readingOf({ requestId: 'r'.repeat(SIGN_IN_BOUNDS.requestId + 1) })
    expect(valueOf(reading, 'Request ID')).toMatch(/\.\.\."$/)
    expect(reading.severe).toBe(true)
  })

  it('cuts a site name past its bound, says so and rates the request at the top', () => {
    const reading = readingOf({ domain: `${'a'.repeat(SIGN_IN_BOUNDS.site)}.example` })
    expect(valueOf(reading, 'Site')).toMatch(/\.\.\."$/)
    expect(reading.warnings).toContain(TOO_LONG)
    expect(reading.severe).toBe(true)
  })

  it('keeps the headline to the start of a long site name, since the Site row has it whole', () => {
    expect(readingOf({ domain: `${'a'.repeat(100)}.example` }).headline.length).toBeLessThan(90)
  })
})

describe('the line a sign-in comes to', () => {
  it('lets the registered decoder answer a sign-in longer than the 500 characters any other built-in decoder may', () => {
    const outcome = bounded.decode('eth', payloadOf({ statement: longStatement(600) }))
    expect(outcome.ok).toBe(true)
    expect(outcome.ok && outcome.facts.length).toBeGreaterThan(500)
    expect(outcome.ok && outcome.facts).toContain('full control of this account.')
  })

  it('holds the worst message the cap allows, a tab in every byte of every part but the domain (five characters a byte), without dropping a row or cutting the line', () => {
    const each = Math.floor((MAX_MESSAGE_BYTES - 2000) / (MAX_RESOURCES + 3))
    const tabs = '\t'.repeat(each)
    const parts: Parts = {
      scheme: 'https',
      domain: '\u200b'.repeat(40),
      statement: tabs,
      uri: tabs,
      requestId: tabs,
      resources: Array.from({ length: MAX_RESOURCES }, () => tabs)
    }
    expect(payloadOf(parts).length).toBeLessThanOrEqual(MAX_MESSAGE_BYTES + 1)
    const reading = signInReading(signInOf(parts))
    const line = decodeEth(payloadOf(parts)) ?? ''
    expect(line.length).toBeGreaterThan(4.7 * MAX_MESSAGE_BYTES)
    expect(line.length).toBeLessThanOrEqual(MAX_SIGN_IN_LINE)
    expect(line).not.toContain('more facts are not shown')
    expect(line.endsWith('...')).toBe(false)
    expect(reading.rows).toHaveLength(6 + MAX_RESOURCES)
    expect(reading.severe).toBeUndefined()
    expect(bounded.decode('eth', payloadOf(parts)).ok).toBe(true)
  })

  it('draws no more than five characters for a byte of a sign-in, whatever the byte or character is', () => {
    const spelled = (text: string): number => (valueOf(readingOf({ statement: text }), 'Statement') ?? '').length - 2
    expect(spelled('\t')).toBe(5)
    expect(spelled('\r')).toBe(5)
    for (const character of ['\u00ad', '\u061c', '\u200b', '\u2800', '\u3164', '\ufe0f', '\u{e0100}', '\u{e0001}']) {
      expect(spelled(character) / new TextEncoder().encode(character).length, character.codePointAt(0)?.toString(16)).toBeLessThanOrEqual(5)
    }
  })

  it('has a bound no message the cap allows can reach, whatever it is made of', () => {
    expect(SIGN_IN_BOUNDS.statement).toBeGreaterThanOrEqual(MAX_MESSAGE_BYTES * 5)
    expect(MAX_SIGN_IN_LINE).toBeGreaterThan(SIGN_IN_BOUNDS.statement)
  })
})
