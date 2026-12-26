import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { RegistryEdit, RegistryReplacement } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ORIGIN, installed, seeded } from '../../integrations/tests/support.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { cryptoSource } from '../builtins.js'
import { createCryptoReplace, replaceQuestion } from '../crypto-replace.js'
import type { CryptoReplaceDeps } from '../crypto-replace.js'

const nostr: Integration = { type: 'crypto', id: 'test-nostr', name: 'Test Nostr', codes: ['NOSTR_0_1'] }
const ROW = { id: `${ORIGIN}#test-nostr`, key: 'NOSTR_0_1' }
/** A build's own Crypto of a coin an installed one takes the place of: the build ships none of Nostr, so the row stands for the kind of row Replace asks about. */
const NOSTR_CRYPTO_ID = 'builtin:test-own-nostr'
const OWN_NOSTR: NewBuiltIn = { builtIn: true, id: NOSTR_CRYPTO_ID, type: 'crypto', key: 'NOSTR_0_1', name: 'Orivon Nostr', provides: ['NOSTR_0_1'], installedAt: 0 }
const BUILT_IN = { id: NOSTR_CRYPTO_ID, key: 'NOSTR_0_1' }
const SITE_HOST = new URL(ORIGIN).host
const pressed = (response: number): QuestionResult => ({ response, checkboxChecked: false, clicked: true })

function setup (extra: Partial<CryptoReplaceDeps> = {}, answer: QuestionResult = pressed(1), privateSession = false, refusal: 'list-unreadable' | undefined = undefined) {
  let entries: readonly IntegrationEntry[] = seeded(...cryptoSource(), OWN_NOSTR, installed(nostr, 'NOSTR_0_1'))
  const asked: QuestionSpec[] = []
  const service: CryptoReplaceDeps['service'] = {
    entries: () => entries,
    privateSession,
    own: (row: IntegrationEntry) => row.builtIn,
    wouldRefuse: () => refusal,
    change: (edit: (rows: readonly IntegrationEntry[]) => RegistryEdit | RegistryReplacement) => {
      const result = edit(entries)
      if (!result.ok) return { ok: false, reason: result.reason }
      entries = result.entries
      return { ok: true }
    }
  } as never
  const replace = createCryptoReplace({ service, turnedOff: () => false, changesAddressOf: async () => undefined, addressesKept: async () => async () => ({ unchecked: [] }), addressesHeld: async () => ({ addresses: [] }), ...extra })
  const ask = async (spec: QuestionSpec): Promise<QuestionResult> => { asked.push(spec); return answer }
  const stateOf = (id: string, key: string): string | undefined => entries.find((row) => row.id === id && row.key === key)?.state
  return { replace, ask, asked, stateOf, set: (next: readonly IntegrationEntry[]) => { entries = next } }
}

describe('replacing the Crypto of a coin while a file of the registry cannot be used', () => {
  it('is refused before the double-press question, and the Crypto in use stays', async () => {
    const { replace, ask, asked, stateOf } = setup({}, pressed(1), false, 'list-unreadable')
    expect(await replace.use(ROW, ask)).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(asked).toEqual([])
    expect(stateOf(BUILT_IN.id, BUILT_IN.key)).toBe('on')
    expect(stateOf(ROW.id, ROW.key)).toBe('idle')
  })
})

describe('replacing the Crypto of a coin', () => {
  it('tells apart two Cryptos of one name by where each came from, and marks one that calls itself the browser\'s', () => {
    const current = { key: 'ETH_0_1', name: 'Orivon Ethereum', builtIn: false, origin: 'https://own.example' } as IntegrationEntry
    const next = { key: 'ETH_0_1', name: 'Orivon Ethereum', builtIn: false, origin: 'https://other.example' } as IntegrationEntry
    const question = replaceQuestion(next, current, (row) => row === current)
    expect(question.title).toBe('Replace your Ethereum support from Orivon Ethereum with Orivon Ethereum (as it names itself) from other.example?')
    expect(question.detail).toContain('Orivon Ethereum (as it names itself) would decide')
    expect(question.buttons?.[0]).toBe('Keep Orivon Ethereum')
  })

  it('asks in the words of the coin, with the one that stays and a second press to replace', async () => {
    const { asked, replace, ask } = setup()
    void replace.use(ROW, ask)
    return Promise.resolve().then(() => {
      const [question] = asked
      expect(question?.title).toBe(`Replace your Nostr support from Orivon Nostr (built in) with Test Nostr from ${SITE_HOST}?`)
      expect(question?.message).toBe('Orivon Nostr stays installed but idle, so you can go back in one click (Integrations > Crypto).')
      expect(question?.buttons).toEqual(['Keep Orivon Nostr', 'Replace'])
      expect(question?.doublePress).toEqual([1])
      expect(question?.doublePressNote).toBe('Press Replace twice: Test Nostr would decide what your account is asked to sign.')
      expect(question?.cancelId).toBe(0)
      expect(question?.detail).toContain('Orivon does not check those words')
      expect(question?.detail).not.toContain('You still read')
    })
  })

  it('makes a Crypto for a coin the build does not run the default with no question, and no offer is made for it', async () => {
    const other: Integration = { type: 'crypto', id: 'other-monero', name: 'Other Monero', codes: ['XMR_0_1'] }
    const { replace, ask, asked, set, stateOf } = setup()
    set(seeded(...cryptoSource(), OWN_NOSTR, installed(other, 'XMR_0_1')))
    const ref = { id: `${ORIGIN}#other-monero`, key: 'XMR_0_1' }
    await replace.offer([ref], ask)
    expect(asked).toEqual([])
    expect(await replace.use(ref, ask)).toEqual({ ok: true })
    expect(asked).toEqual([])
    expect(stateOf(ref.id, ref.key)).toBe('on')
  })

  it('replaces on the second button, leaves the old one idle and the other coins alone', async () => {
    const bitcoin: Integration = { type: 'crypto', id: 'test-bitcoin', name: 'Test Bitcoin', codes: ['BTC_0_1'] }
    const { replace, ask, set, stateOf } = setup()
    set(seeded(...cryptoSource(), OWN_NOSTR, installed(nostr, 'NOSTR_0_1'), installed(bitcoin, 'BTC_0_1')))
    const bitcoinRow = { id: `${ORIGIN}#test-bitcoin`, key: 'BTC_0_1' }
    expect(await replace.use(bitcoinRow, ask)).toEqual({ ok: true })
    expect(await replace.use(ROW, ask)).toEqual({ ok: true })
    expect(stateOf(ROW.id, ROW.key)).toBe('on')
    expect(stateOf(BUILT_IN.id, BUILT_IN.key)).toBe('idle')
    expect(stateOf(bitcoinRow.id, bitcoinRow.key)).toBe('on')
  })

  it.each([
    ['the first button', pressed(0)],
    ['a way out of the question', { response: 0, checkboxChecked: false } satisfies QuestionResult],
    ['a click on the second button that was not a click', { response: 1, checkboxChecked: false } satisfies QuestionResult]
  ])('changes nothing when the answer is %s', async (_name, answer) => {
    const { replace, ask, stateOf } = setup({}, answer)
    expect(await replace.use(ROW, ask)).toEqual({ ok: false, reason: 'declined', detail: 'Orivon Nostr stays as it was: you did not replace it.' })
    expect(stateOf(ROW.id, ROW.key)).toBe('idle')
    expect(stateOf(BUILT_IN.id, BUILT_IN.key)).toBe('on')
  })

  it('goes back to the build\'s Crypto with no question', async () => {
    const { replace, ask, asked, stateOf } = setup()
    await replace.use(ROW, ask)
    asked.length = 0
    expect(await replace.use(BUILT_IN, ask)).toEqual({ ok: true })
    expect(asked).toEqual([])
    expect(stateOf(BUILT_IN.id, BUILT_IN.key)).toBe('on')
    expect(stateOf(ROW.id, ROW.key)).toBe('idle')
  })

  it('asks the same question again for an idle installed Crypto made the default', async () => {
    const { replace, ask, asked } = setup()
    await replace.use(ROW, ask)
    await replace.use(BUILT_IN, ask)
    asked.length = 0
    await replace.use(ROW, ask)
    expect(asked).toHaveLength(1)
  })

  it('asks nothing of the Crypto that already answers', async () => {
    const { replace, ask, asked } = setup()
    await replace.use(ROW, ask)
    asked.length = 0
    expect(await replace.use(ROW, ask)).toEqual({ ok: true })
    expect(asked).toEqual([])
  })

  it('refuses a Replace when a connected site would meet another address', async () => {
    const { replace, ask, asked, stateOf } = setup({ changesAddressOf: async () => ({ site: 'bisq.eth', kind: 'moved' }) })
    expect(await replace.use(ROW, ask)).toEqual({ ok: false, reason: 'failed', detail: 'Test Nostr spells the address of bisq.eth differently from Orivon Nostr, so Orivon Nostr stays.' })
    expect(asked).toHaveLength(1)
    expect(stateOf(BUILT_IN.id, BUILT_IN.key)).toBe('on')
  })


  it('refuses a Replace when a site cannot be checked, and says to unlock', async () => {
    const { replace, ask, stateOf } = setup({ changesAddressOf: async () => ({ site: 'bisq.eth', kind: 'unchecked' }) })
    expect(await replace.use(ROW, ask)).toEqual({ ok: false, reason: 'failed', detail: 'Orivon could not check the address of bisq.eth; unlock your wallet and try again. Orivon Nostr stays.' })
    expect(stateOf(BUILT_IN.id, BUILT_IN.key)).toBe('on')
  })

  it('gives the Crypto no site\'s key until the person answers Replace', async () => {
    let checks = 0
    const { replace, ask } = setup({ changesAddressOf: async () => { checks += 1; return undefined } }, pressed(0))
    await replace.use(ROW, ask)
    expect(checks).toBe(0)
  })

  it('refuses a row Orivon turned off, a private window and a row that is not a Crypto, before any question', async () => {
    const { ask, asked } = setup()
    expect(await setup({ turnedOff: () => true }).replace.use(ROW, ask)).toEqual({ ok: false, reason: 'turned-off' })
    expect(await setup({}, pressed(1), true).replace.use(ROW, ask)).toEqual({ ok: false, reason: 'private-session' })
    expect(await setup().replace.use({ id: 'nothing', key: 'NOSTR_0_1' }, ask)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(asked).toEqual([])
  })

  it('offers the replacement of each idle row it is given, and tells the person why one was not made', async () => {
    const { replace, ask, asked, stateOf } = setup()
    await replace.offer([ROW, { id: ROW.id, key: 'ETH_0_1' }], ask)
    expect(asked).toHaveLength(1)
    expect(stateOf(ROW.id, ROW.key)).toBe('on')

    const refused = setup({ changesAddressOf: async () => ({ site: 'bisq.eth', kind: 'moved' }) })
    await refused.replace.offer([ROW], refused.ask)
    expect(refused.asked.map((spec) => [spec.kind, spec.title])).toEqual([['consent', `Replace your Nostr support from Orivon Nostr (built in) with Test Nostr from ${SITE_HOST}?`], ['notice', 'Not replaced']])
  })

  it('writes the question with a name that is not the coin\'s as the code', () => {
    const entries = seeded(...cryptoSource(), OWN_NOSTR, installed({ ...nostr, codes: ['XMR_0_1'] }, 'XMR_0_1'))
    const next = entries.find((row) => row.key === 'XMR_0_1') as IntegrationEntry
    const current = entries.find((row) => row.id === NOSTR_CRYPTO_ID) as IntegrationEntry
    expect(replaceQuestion(next, current, (row) => row.builtIn).title).toContain('Replace your XMR_0_1 support')
  })
})
