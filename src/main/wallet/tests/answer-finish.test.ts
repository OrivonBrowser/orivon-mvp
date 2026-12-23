// What an Account's answer is to the wallet: the check of a digest a site's own coin asked for, which the wallet makes itself, and what each party's fault does to the person, the
// report and the Account. A request an installed Crypto made is judged by the Crypto (`sign-flow-answer.test.ts`, the packages' `finish` tests).
import { randomBytes } from 'node:crypto'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { finishingAsGiven } from '../answer-finish.js'
import { answered } from '../sign-flow.js'
import type { Session } from '../wallet-session.js'

const KEY = new Uint8Array(32).fill(7)
const OTHER_KEY = new Uint8Array(32).fill(8)
const DIGEST = Uint8Array.from(randomBytes(32))

const DIGESTS = [
  ['ECDSA', 'secp256k1-ecdsa', 'digest-ecdsa', secp256k1.getPublicKey(KEY, true), (key: Uint8Array) => { const made = secp256k1.sign(DIGEST, key); return Uint8Array.from([...made.toCompactRawBytes(), made.recovery]) }],
  ['Schnorr', 'secp256k1-schnorr', 'digest-schnorr', schnorr.getPublicKey(KEY), (key: Uint8Array) => schnorr.sign(DIGEST, key)]
] as const

const account = (): Pick<Session, 'address'> => ({ address: { accountEntryId: 'installed-account' } }) as unknown as Pick<Session, 'address'>

afterEach(() => { setProblemNoter(() => undefined) })

describe.each(DIGESTS)('a %s digest a site\'s coin asked to have signed', (_name, scheme, payloadType, publicKey, sign) => {
  const finish = finishingAsGiven({ scheme, payloadType, payload: DIGEST }, { publicKey })

  it('is given back when the key read for the path signed it', async () => {
    const signature = sign(KEY)
    expect(await finish(signature)).toEqual({ ok: true, value: signature })
  })

  it('is the Account\'s fault when another key signed it, when a byte is changed, and when the answer is no signature at all', async () => {
    const changed = sign(KEY).slice()
    changed[5] = (changed[5] ?? 0) ^ 1
    for (const bad of [sign(OTHER_KEY), changed, new Uint8Array(), undefined as never]) expect(await finish(bad)).toEqual({ ok: false, fault: 'account', reason: 'signature' })
  })

  it('is refused when the payload is no digest of 32 bytes, which an Account should not have signed', async () => {
    expect(await finishingAsGiven({ scheme, payloadType, payload: DIGEST.slice(0, 31) }, { publicKey })(sign(KEY))).toMatchObject({ ok: false, fault: 'account' })
  })
})

describe('a payload type the wallet has no check for', () => {
  it('gives nothing back', async () => {
    const request = { scheme: 'secp256k1-ecdsa', payloadType: 'made-up-type', payload: DIGEST }
    expect(await finishingAsGiven(request, { publicKey: secp256k1.getPublicKey(KEY, true) })(new Uint8Array(65).fill(2))).toEqual({ ok: false, fault: 'unchecked' })
  })

  it('shows the generic words, leaves a note for a report, and strikes no Account', () => {
    const notes: NewProblem[] = []
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const said: string[] = []
    const strike = vi.fn()
    expect(answered({ say: (line) => said.push(line), strike }, account(), { ok: false, fault: 'unchecked' })).toEqual({ ok: false, reason: 'failed' })
    expect(strike).not.toHaveBeenCalled()
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ area: 'wallet', code: 'unchecked-payload-type' })
    expect(said).toHaveLength(1)
  })
})

describe('an answer the wallet judged and refused', () => {
  it('strikes the installed Account once, and names the reason for the log', () => {
    const strike = vi.fn()
    expect(answered({ say: () => {}, strike }, account(), { ok: false, fault: 'account', reason: 'signature' })).toEqual({ ok: false, reason: 'bad-signature', why: 'signature' })
    expect(strike).toHaveBeenCalledTimes(1)
  })
})
