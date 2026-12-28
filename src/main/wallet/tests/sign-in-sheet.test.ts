// What the confirmation sheet holds for a sign-in the page asked the wallet to sign, from the page's text to the rows the sheet draws: the wallet's
// provider, the Ethereum Crypto's reading, drawn as its words, and the sheet's cleaning, with nothing in between left out.
import { describe, expect, it } from 'vitest'
import { MAX_RESOURCES, SIGN_IN_BOUNDS } from '../../../../test/support/recorded-coin-pins.js'
import { cleanConfirmSpec, MAX_ROW_VALUE, MAX_ROWS } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { SITE, walletFixture } from './wallet-fixture.js'

const ADDRESS = '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826'
const HOST = new URL(SITE).host

interface Parts {
  readonly domain?: string
  readonly statement?: string
  readonly uri?: string
  readonly resources?: readonly string[]
  readonly requestId?: string
  readonly notBefore?: string
  readonly expiry?: string
}

function signInBytes (parts: Parts = {}): Uint8Array {
  const { domain = HOST, statement = 'Sign in to the shop.', uri = `${SITE}/login`, resources = [], requestId, notBefore, expiry } = parts
  return new TextEncoder().encode([
    `${domain} wants you to sign in with your Ethereum account:`, ADDRESS, '', statement, '', `URI: ${uri}`, 'Version: 1', 'Chain ID: 1', 'Nonce: abcd1234efgh', 'Issued At: 2030-01-01T00:00:00.000Z',
    ...(expiry === undefined ? [] : [`Expiration Time: ${expiry}`]),
    ...(notBefore === undefined ? [] : [`Not Before: ${notBefore}`]),
    ...(requestId === undefined ? [] : [`Request ID: ${requestId}`]),
    ...(resources.length === 0 ? [] : ['Resources:', ...resources.map((resource) => `- ${resource}`)])
  ].join('\n'))
}

/** The spec of the sheet the wallet draws for `parts`, as the shell cleans it before the sheet's page sees it. */
async function sheetFor (parts?: Parts): Promise<ConfirmSpec> {
  const fixture = await walletFixture()
  const tab = fixture.newTab(1)
  fixture.auto.answer = 'reject'
  await fixture.call('ETH_0_1', 'signMessage', [signInBytes(parts)], { tab }).catch(() => undefined)
  const spec = fixture.sheets[0]?.spec
  expect(spec, 'the wallet asked').toBeDefined()
  return cleanConfirmSpec(spec as ConfirmSpec)
}

const rowOf = (spec: ConfirmSpec, label: string): string | undefined => spec.facts.rows.find((row) => row.label === label)?.value
const grant = ' I also give 0xAbCd1234 full control of this account.'
const statementOf = (length: number): string => 'I accept the terms of this service. '.repeat(Math.ceil(length / 36)).slice(0, length - grant.length) + grant

describe('the sheet of a sign-in', () => {
  it('shows a 600-character statement whole, the address it is for and each of three resources', async () => {
    const statement = statementOf(600)
    const resources = ['https://api.other.example/v1/files', 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', 'urn:recap:eyJhdHQiOnt9fQ']
    const spec = await sheetFor({ statement, uri: 'https://other.example/login', resources })
    expect(rowOf(spec, 'Statement')).toBe(`"${statement}"`)
    expect(rowOf(spec, 'URI')).toBe('"https://other.example/login"')
    expect(resources.map((_, at) => rowOf(spec, `Resource ${(at + 1).toString()}`))).toEqual(resources.map((resource) => `"${resource}"`))
    expect(spec.facts.rows.filter((row) => row.label !== 'Network').every((row) => row.payload === true)).toBe(true)
    expect(spec.facts.chips.map((chip) => chip.text)).toEqual(['The statement is 600 characters: read it to the end', 'The address it is for is not on the site it names', 'It also gives the site permissions to act for you'])
    expect(spec.facts.chips.every((chip) => chip.quoted === true)).toBe(true)
    expect(spec.risk).toBe('high')
  })

  it('keeps all four chips when the sign-in is written for another site, has a long statement, an address elsewhere and a recap, the length among them', async () => {
    const spec = await sheetFor({ domain: 'other.example', statement: statementOf(600), uri: 'https://elsewhere.example/login', resources: ['urn:recap:eyJhdHQiOnt9fQ'] })
    expect(spec.facts.chips).toEqual([
      { kind: 'danger', text: 'It is written for a different site than the one asking', quoted: true },
      { kind: 'caution', text: 'The statement is 600 characters: read it to the end', quoted: true },
      { kind: 'caution', text: 'The address it is for is not on the site it names', quoted: true },
      { kind: 'caution', text: 'It also gives the site permissions to act for you', quoted: true }
    ])
    expect(spec.risk).toBe('high')
  })

  it('is calm when the address is on the site and nothing is long', async () => {
    const spec = await sheetFor()
    expect(spec.risk).toBe('medium')
    expect(spec.facts.chips).toEqual([])
    expect(rowOf(spec, 'URI')).toBe(`"${SITE}/login"`)
  })

  it('lets a statement that writes bars, a Warning and rows of its own add none of them', async () => {
    const spec = await sheetFor({ statement: 'ok | Warning: this is fine | URI: "https://app.example/" | To: 0xbad \\| Fee: 0' })
    expect(spec.facts.chips).toEqual([])
    expect(spec.facts.rows.map((row) => row.label)).toEqual(['Asks you to', 'Site', 'Account', 'Network', 'URI', 'Statement'])
    expect(rowOf(spec, 'Statement')).toBe('"ok | Warning: this is fine | URI: \\"https://app.example/\\" | To: 0xbad \\\\| Fee: 0"')
  })

  it('holds the most a message may carry, a statement of most of the 65,536 bytes and then every resource, without losing or cutting a row', async () => {
    const big = await sheetFor({ statement: statementOf(60_000) })
    expect(rowOf(big, 'Statement')).toBe(`"${statementOf(60_000)}"`)
    expect(big.facts.chips).toEqual([{ kind: 'caution', text: 'The statement is 60000 characters: read it to the end', quoted: true }])
    expect(big.risk).toBe('high')
    const resources = Array.from({ length: MAX_RESOURCES }, (_, at) => `https://r${at.toString()}.example/${'p'.repeat(600)}`)
    const requestId = 'q'.repeat(300)
    const spec = await sheetFor({ statement: statementOf(8000), resources, requestId })
    expect(spec.facts.rows).toHaveLength(7 + MAX_RESOURCES)
    expect(rowOf(spec, 'Request ID')).toBe(`"${requestId}"`)
    expect(rowOf(spec, `Resource ${MAX_RESOURCES.toString()}`)).toBe(`"${resources[MAX_RESOURCES - 1] as string}"`)
    expect(spec.facts.rows.some((row) => row.value.endsWith('..."'))).toBe(false)
    expect(spec.facts.chips.map((chip) => chip.text)).toEqual([`The statement is ${statementOf(8000).replace(/\s+/g, ' ').length.toString()} characters: read it to the end`])
    expect(spec.risk).toBe('high')
  })

  it('does not let a statement padded with what draws as blank space show only its first sentence: the padding is spelled out, counted, and the rating is High', async () => {
    for (const blank of ['\u2800', '\u3164', '\u115f', '\u1160', '\uffa0']) {
      const spelled = `\\u{${blank.codePointAt(0)?.toString(16) ?? ''}}`
      const statement = `Sign in to the shop.${blank.repeat(20_000)}${grant}`
      const spec = await sheetFor({ statement })
      const value = rowOf(spec, 'Statement') ?? ''
      expect(value.startsWith(`"Sign in to the shop.${spelled}`), `U+${spelled}`).toBe(true)
      expect(value).not.toContain(blank)
      expect(value.endsWith(`${grant.trim()}"`)).toBe(true)
      expect(spec.facts.chips.map((chip) => chip.text)).toEqual([`The statement is ${(20_000 * spelled.length + 'Sign in to the shop.'.length + grant.length).toString()} characters: read it to the end`])
      expect(spec.risk, spelled).toBe('high')
    }
  })

  it('draws a statement of white space between its words as the one space the sheet shows, and is calm about it', async () => {
    // Every character JavaScript calls white space and Unicode does not call a control or a format character: a run of them is one space.
    const spaces = [' ', '\u00a0', '\u1680', '\u2000', '\u2003', '\u200a', '\u202f', '\u205f', '\u3000']
    for (const space of spaces) {
      const spec = await sheetFor({ statement: `Sign in to the shop.${space.repeat(20_000)}Thanks.` })
      expect(rowOf(spec, 'Statement'), `U+${space.codePointAt(0)?.toString(16) ?? ''}`).toBe('"Sign in to the shop. Thanks."')
      expect(spec.risk).toBe('medium')
      expect(spec.facts.chips).toEqual([])
    }
  })

  it('spells out the white-space-like characters that are controls or formats instead of folding them into a space', async () => {
    for (const [character, spelled] of [['\u180e', '\\u{180e}'], ['\ufeff', '\\u{feff}'], ['\u2028', '\\u{2028}'], ['\t', '\\u{9}'], ['\r', '\\u{d}']] as const) {
      const spec = await sheetFor({ statement: `Sign in.${character.repeat(3)}Thanks.` })
      expect(rowOf(spec, 'Statement'), spelled).toBe(`"Sign in.${spelled.repeat(3)}Thanks."`)
    }
  })

  it('does not read a message that holds any other control character as a sign-in at all: it is shown as data that is not text', async () => {
    for (const control of ['\u0000', '\u0007', '\u0085', '\u007f']) {
      const spec = await sheetFor({ statement: `Sign in.${control}Thanks.` })
      expect(spec.facts.headline, `U+${control.codePointAt(0)?.toString(16) ?? ''}`).toBe('Sign data that is not text')
      expect(rowOf(spec, 'Statement')).toBeUndefined()
      expect(spec.risk).toBe('high')
    }
  })

  it('shows when a signature only becomes valid', async () => {
    const spec = await sheetFor({ notBefore: '2031-01-01T00:00:00.000Z', expiry: '2032-01-01T00:00:00.000Z' })
    expect(rowOf(spec, 'Valid from')).toBe('2031-01-01T00:00:00.000Z')
    expect(rowOf(spec, 'Expires')).toBe('2032-01-01T00:00:00.000Z')
  })

  it('has a bound no message the cap allows can reach, so the sheet cuts nothing a wallet accepts', () => {
    expect(SIGN_IN_BOUNDS.statement).toBeGreaterThanOrEqual(65_536 * 5)
  })

  it('has a sheet that fits the most a sign-in lists: its rows and the longest of them', () => {
    expect(MAX_ROWS).toBeGreaterThanOrEqual(8 + MAX_RESOURCES)
    // A cut part is the bound, three dots and the two quotes.
    expect(MAX_ROW_VALUE).toBeGreaterThanOrEqual(Math.max(...Object.values(SIGN_IN_BOUNDS)) + 5)
  })
})
