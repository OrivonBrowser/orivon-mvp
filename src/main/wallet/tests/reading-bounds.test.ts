// The longest row a reading may hold is one number: what the standard lets a Crypto answer, what the browser takes, and what the sheet draws whole. A page chooses how long a message is, so a
// Crypto that draws all of the longest one is never taken for one that broke a rule.
import { describe, expect, it } from 'vitest'
import { MAX_VALUE } from '../../../packages/wallet/eth/facts.js'
import { checkResult } from '../../../standards/call-shape.js'
import type { FunctionSpec } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { MAX_MESSAGE_BYTES } from '../../../../test/support/recorded-coin-pins.js'
import { cleanConfirmSpec, MAX_ROW_VALUE } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { readingOf } from '../crypto-client.js'
import { fixtureCrypto } from './one-path-support.js'
import { SITE, walletFixture } from './wallet-fixture.js'

const rules = OFFICIAL_MODULES.find((module) => module.code === 'CRYPTO_RULES_0_2')?.functions as Readonly<Record<string, FunctionSpec>>
const reading = (value: string) => ({ ok: true, facts: { headline: 'Sign in', rows: [{ label: 'Statement', value }], chips: [] } })

/** A sign-in the wallet accepts, of `MAX_MESSAGE_BYTES` in all, whose statement is of the characters that take the most to draw. */
function longestSignIn (): { readonly bytes: Uint8Array, readonly tabs: number } {
  const written = (statement: string): string => [
    `${new URL(SITE).host} wants you to sign in with your Ethereum account:`, '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826', '', statement, '', `URI: ${SITE}/login`, 'Version: 1', 'Chain ID: 1',
    'Nonce: abcd1234efgh', 'Issued At: 2030-01-01T00:00:00.000Z'].join('\n')
  const tabs = MAX_MESSAGE_BYTES - written('').length
  return { bytes: new TextEncoder().encode(written('\t'.repeat(tabs))), tabs }
}

describe('the longest row of a reading', () => {
  it.each(['read', 'readMany'])('is as long in the standard\'s `%s`, in the browser and in the wallet\'s own Crypto as on the sheet', (fn) => {
    expect(checkResult(rules[fn] as FunctionSpec, reading('x'.repeat(MAX_ROW_VALUE))).ok).toBe(true)
    expect(checkResult(rules[fn] as FunctionSpec, reading('x'.repeat(MAX_ROW_VALUE + 1))).ok).toBe(false)
    expect(readingOf(reading('x'.repeat(MAX_ROW_VALUE)))).toBeDefined()
    expect(readingOf(reading('x'.repeat(MAX_ROW_VALUE + 1)))).toBeUndefined()
    expect(MAX_VALUE).toBe(MAX_ROW_VALUE)
  })

  it('holds the longest sign-in a page can ask for whole, and counts nothing against the Crypto that read it', async () => {
    const { bytes, tabs } = longestSignIn()
    const shapes: boolean[] = []
    const crypto = fixtureCrypto({ read: async (_args, own) => { const answer = await own(); shapes.push(checkResult(rules['read'] as FunctionSpec, answer).ok); return answer } })
    const fixture = await walletFixture({ onePath: { clientFor: crypto.clientFor } })
    fixture.auto.answer = 'reject'
    await fixture.call('ETH_0_1', 'signMessage', [bytes], { tab: fixture.newTab(1) }).catch(() => undefined)
    expect(shapes).toEqual([true])
    expect(crypto.struck).toEqual([])
    const spec = cleanConfirmSpec(fixture.sheets[0]?.spec as ConfirmSpec)
    expect(spec.readBy).toBeDefined()
    expect(spec.facts.rows.find((row) => row.label === 'Statement')?.value).toBe(`"${'\\u{9}'.repeat(tabs)}"`)
  })
})
