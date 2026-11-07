// What the confirmation sheet holds for a sign-in the page asked the wallet to sign, from the page's text to the rows the sheet draws: the wallet's
// own provider, the decoder it names and the sheet's cleaning, with nothing in between left out.
import { describe, expect, it } from 'vitest'
import { MAX_RESOURCES, SIGN_IN_BOUNDS } from '../../../wallet/eth/eth-siwe.js'
import { cleanConfirmSpec, MAX_ROW_VALUE, MAX_ROWS } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { SITE, walletFixture } from './wallet-fixture.js'

const ADDRESS = '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826'
const HOST = new URL(SITE).host

interface Parts {
  readonly statement?: string
  readonly uri?: string
  readonly resources?: readonly string[]
  readonly requestId?: string
}

function signInBytes (parts: Parts = {}): Uint8Array {
  const { statement = 'Sign in to the shop.', uri = `${SITE}/login`, resources = [], requestId } = parts
  return new TextEncoder().encode([
    `${HOST} wants you to sign in with your Ethereum account:`, ADDRESS, '', statement, '', `URI: ${uri}`, 'Version: 1', 'Chain ID: 1', 'Nonce: abcd1234efgh', 'Issued At: 2030-01-01T00:00:00.000Z',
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
    expect(spec.facts.chips.map((chip) => chip.text)).toEqual(['The address it is for is not on the site it names', 'It also gives the site permissions to act for you'])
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
    expect(spec.facts.rows.map((row) => row.label)).toEqual(['Site', 'Account', 'Network', 'URI', 'Statement'])
    expect(rowOf(spec, 'Statement')).toBe('"ok | Warning: this is fine | URI: \\"https://app.example/\\" | To: 0xbad \\\\| Fee: 0"')
  })

  it('holds the most a message may carry, every part at its bound and every resource, without losing or cutting one', async () => {
    const resources = Array.from({ length: MAX_RESOURCES }, (_, at) => `https://r${at.toString()}.example/${'p'.repeat(SIGN_IN_BOUNDS.resource - 30)}`)
    const statement = statementOf(SIGN_IN_BOUNDS.statement)
    const requestId = 'q'.repeat(SIGN_IN_BOUNDS.requestId)
    const spec = await sheetFor({ statement, resources, requestId, uri: `${SITE}/${'u'.repeat(SIGN_IN_BOUNDS.uri - SITE.length - 1)}` })
    expect(spec.facts.rows).toHaveLength(6 + MAX_RESOURCES)
    expect(rowOf(spec, 'Statement')).toBe(`"${statement}"`)
    expect(rowOf(spec, 'Request ID')).toBe(`"${requestId}"`)
    expect(rowOf(spec, `Resource ${MAX_RESOURCES.toString()}`)).toBe(`"${resources[MAX_RESOURCES - 1] as string}"`)
    expect(spec.facts.rows.some((row) => row.value.endsWith('..."'))).toBe(false)
    expect(spec.risk).toBe('medium')
  })

  it('says a part past its bound was cut, and is rated at the top', async () => {
    const spec = await sheetFor({ statement: statementOf(SIGN_IN_BOUNDS.statement + 40) })
    expect(rowOf(spec, 'Statement')).toMatch(/\.\.\."$/)
    expect(spec.facts.chips.map((chip) => chip.text)).toContain('Part of it is too long to show in full')
    expect(spec.risk).toBe('severe')
  })

  it('has a sheet that fits the most a sign-in lists: its rows and the longest of them', () => {
    expect(MAX_ROWS).toBeGreaterThanOrEqual(7 + MAX_RESOURCES)
    // A cut part is the bound, three dots and the two quotes.
    expect(MAX_ROW_VALUE).toBeGreaterThanOrEqual(Math.max(...Object.values(SIGN_IN_BOUNDS)) + 5)
  })
})
