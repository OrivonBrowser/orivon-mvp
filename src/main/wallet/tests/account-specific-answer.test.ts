// A site's own coin receives what an Account answers, so the wallet judges the answer to a digest request before the door gives it over.
import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { hexToBytes } from '@noble/hashes/utils.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { CallContext } from '../../../standards/call-context.js'
import { signDigestPayload } from '../../../wallet/sign-payloads/digest.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { createAccountSpecificGrants } from '../account-specific-grant.js'
import { createAccountSpecificSeat } from '../account-specific-wiring.js'
import type { RunningOnTheFly } from '../account-specific-door.js'

import { walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const SITE = 'https://token-site.eth'
const PRINCIPAL = integrationPrincipal(SITE, 'support') ?? ''
const HASH = 'a'.repeat(64)
const RUNNING: RunningOnTheFly = { origin: SITE, declarationHash: HASH, name: 'Support', code: 'TOKEN_0_1@token-site.eth' }
const PATH = "m/9'/0'/0'"
const DIGEST = new Uint8Array(32).fill(7)
const OTHER_KEY = hexToBytes('11'.repeat(32))
const WORDS = 'Your account returned a signature that does not match its key.'

afterEach(() => { setProblemNoter(() => undefined) })

async function door (onePath = true): Promise<{ fixture: WalletFixture, call: (scheme: string, payloadType: string) => Promise<unknown> }> {
  const fixture = await walletFixture()
  fixture.auto.answer = 'confirm'
  fixture.newTab(7, SITE)
  const grants = createAccountSpecificGrants(null)
  grants.grant({ principal: PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: FIXTURE_ACCOUNT_ID, accountId: fixture.accountId, label: 'Main account' }, duration: 'remembered' })
  const seat = createAccountSpecificSeat({
    grants,
    onePath,
    running: (principal) => principal === PRINCIPAL ? RUNNING : undefined,
    service: {
      sources: async () => ({ accounts: [{ entryId: FIXTURE_ACCOUNT_ID, summary: { id: fixture.accountId, label: 'Main account', providerOrigin: 'builtin' } }] }) as never,
      accountOf: () => fixture.account
    },
    flow: fixture.flow,
    prompt: vi.fn(),
    notice: vi.fn(),
    loadedUnder: async () => 'checked',
    strike: () => {}
  })
  const serves: CallContext = { caller: PRINCIPAL, onBehalfOf: SITE, sender: 7, depth: 2, deadlineAt: Date.now() + 60_000 }
  const call = async (scheme: string, payloadType: string) => await seat.call({ principal: PRINCIPAL, fn: 'accountOperate', args: ['', { scheme, path: PATH, payloadType, payload: DIGEST }], serves, signal: new AbortController().signal })
  return { fixture, call }
}

const installedRow = (fixture: WalletFixture): void => {
  const row = fixture.flow.entryOf(FIXTURE_ACCOUNT_ID) as IntegrationEntry
  vi.spyOn(fixture.flow, 'entryOf').mockReturnValue({ ...row, builtIn: false, principal: 'integration:https://acct.example#keys' } as IntegrationEntry)
}

describe('the answer to a digest a site\'s coin asked for', () => {
  it.each([['ECDSA', 'secp256k1-ecdsa', 'digest-ecdsa', 65], ['Schnorr', 'secp256k1-schnorr', 'digest-schnorr', 64]] as const)('is given over when it is the %s signature of the digest by the key read for the path', async (_name, scheme, payloadType, length) => {
    const { fixture, call } = await door()
    setProblemNoter(() => undefined)
    const answer = await call(scheme, payloadType) as { ok: boolean, signature: Uint8Array }
    expect(answer.ok).toBe(true)
    expect(answer.signature).toHaveLength(length)
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['signed'])
  })

  it('is refused before the site\'s code sees it when the signature is by another key, with the words and a strike on an installed Account', async () => {
    const { fixture, call } = await door()
    installedRow(fixture)
    fixture.operate.mockImplementation(async (_id, request) => {
      const outcome = await signDigestPayload(request, { fingerprint: 0, privateKeyAt: () => OTHER_KEY.slice() })
      return outcome.ok ? { ok: true, signature: outcome.signature } : { ok: false, reason: 'failed' }
    })
    await expect(call('secp256k1-ecdsa', 'digest-ecdsa')).rejects.toMatchObject({ code: 'unavailable' })
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
    expect(fixture.struck).toHaveLength(1)
  })

  it.each([['256 KiB of anything the Account holds', new Uint8Array(256 * 1024).fill(9)], ['a signature and a trailing byte', undefined]] as const)('is refused when it is %s instead of exactly a signature', async (_name, extra) => {
    const { fixture, call } = await door()
    fixture.operate.mockImplementation(async (_id, request) => {
      const outcome = await signDigestPayload(request, { fingerprint: 0, privateKeyAt: () => new Uint8Array(32).fill(1) })
      if (!outcome.ok) return { ok: false, reason: 'failed' }
      return { ok: true, signature: extra ?? new Uint8Array([...outcome.signature, 0]) }
    })
    await expect(call('secp256k1-ecdsa', 'digest-ecdsa')).rejects.toMatchObject({ code: 'unavailable' })
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
  })
})
