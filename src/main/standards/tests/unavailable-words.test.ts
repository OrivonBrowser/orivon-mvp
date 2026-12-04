import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, V2_RESOLVER_REFUSES_OWNER } from '../../../protocols/ens/manager-words.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import { RECORD_NOT_AN_ACCOUNT } from '../../../protocols/resolution/pay-to-words.js'
import { KEEP_PAGE_WORDS } from '../../../protocols/verifier-host/keep-words.js'
import { HASH_TYPE_REFUSAL_WORDS } from '../../../wallet/btc/psbt-inspect.js'
import { SEND_REFUSAL_REASONS } from '../../../protocols/verifier-host/light-client/send-refusal.js'
import { SEND_REFUSAL_WORDS, pageInvalidWords, pageUnavailableText, pageUnavailableWords } from '../page-words.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const never = new AbortController().signal

const failing = (id: string, error: Error): CodeProvider => ({ id, name: id, where: 'here', codes: [NET], call: async () => { throw error } })

async function told (...providers: CodeProvider[]): Promise<{ code: string, message: string }> {
  const router = createStandardRouter({
    registry: createStandardRegistry([moduleJson() as StandardModule]).asView(),
    providers: { providersFor: () => providers, coreFor: () => [] },
    now: Date.now
  })
  try {
    await router.forBroker.call({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] as unknown[] }, never)
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
  throw new Error('the call was answered')
}

const ROUTER_WORDS = { code: 'unavailable', message: 'no provider can answer this call now' }
const CLOSED_WORDS = [CANNOT_JUDGE_RESOLVER, CANNOT_READ_RESOLVER, CANNOT_READ_OWNER, CANNOT_FIND_RESOLVER, V2_RESOLVER_REFUSES_OWNER, OFFCHAIN_NOT_FOLLOWED, RECORD_NOT_AN_ACCOUNT, HASH_TYPE_REFUSAL_WORDS, ...KEEP_PAGE_WORDS]

describe('the words a page reads for a name that cannot be judged', () => {
  it('are the eight of the closed set and the six of the node that keeps a site, and nothing else', () => {
    expect(CLOSED_WORDS).toHaveLength(14)
    for (const words of CLOSED_WORDS) expect(pageUnavailableWords(fail('unavailable', words))).toBe(words)
    expect(pageUnavailableWords(fail('unavailable', `${CANNOT_JUDGE_RESOLVER} at 0xabc`))).toBeUndefined()
    expect(pageUnavailableWords(fail('unavailable', 'the server at https://rpc.example said no'))).toBeUndefined()
    expect(pageUnavailableWords('not an error')).toBeUndefined()
    expect(pageUnavailableWords(undefined)).toBeUndefined()
  })
})

describe('what the router tells a page of an unavailable call', () => {
  it.each(CLOSED_WORDS)('passes on the words %#, under the code unavailable', async (words) => {
    expect(await told(failing('p', fail('unavailable', words)))).toEqual({ code: 'unavailable', message: words })
  })

  it('gives any other unavailable the one wording every unavailable has, and never lets a provider\'s own words through', async () => {
    expect(await told(failing('p', fail('unavailable', 'https://rpc.example/key-1234 refused')))).toEqual(ROUTER_WORDS)
    expect(await told(failing('p', fail('unavailable', `${CANNOT_JUDGE_RESOLVER} (0xabc)`)))).toEqual(ROUTER_WORDS)
  })

  it('does not pass the words on under another code', async () => {
    expect(await told(failing('p', fail('invalid', CANNOT_JUDGE_RESOLVER)))).toEqual({ code: 'invalid', message: 'the answer does not have the declared shape' })
    expect(await told(failing('p', fail('limit', CANNOT_JUDGE_RESOLVER)))).toEqual({ code: 'limit', message: 'too many calls' })
  })

  it('says the words of the last provider asked: they are not kept from one that answered before it', async () => {
    const words = failing('words', fail('unavailable', CANNOT_READ_OWNER))
    const plain = failing('plain', fail('unavailable', 'x'))
    expect(await told(words, plain)).toEqual(ROUTER_WORDS)
    expect(await told(plain, words)).toEqual({ code: 'unavailable', message: CANNOT_READ_OWNER })
  })
})

describe('the words a page reads for a send a server refused', () => {
  it('are one sentence for each reason, all different, and nothing else', () => {
    expect(Object.keys(SEND_REFUSAL_WORDS).sort()).toEqual([...SEND_REFUSAL_REASONS].sort())
    expect(new Set(Object.values(SEND_REFUSAL_WORDS)).size).toBe(SEND_REFUSAL_REASONS.length)
    for (const words of Object.values(SEND_REFUSAL_WORDS)) expect(pageInvalidWords(fail('invalid', words))).toBe(words)
    expect(pageInvalidWords(fail('invalid', `${SEND_REFUSAL_WORDS.underpriced} at 0xabc`))).toBeUndefined()
    expect(pageInvalidWords(fail('invalid', 'the server at https://rpc.example said no'))).toBeUndefined()
    expect(pageInvalidWords('not an error')).toBeUndefined()
    expect(pageInvalidWords(undefined)).toBeUndefined()
  })

  it('are passed on by the router under the code invalid, and any other invalid gets the one wording every invalid has', async () => {
    const words = SEND_REFUSAL_WORDS['insufficient-funds']
    expect(await told(failing('p', fail('invalid', words)))).toEqual({ code: 'invalid', message: words })
    expect(await told(failing('p', fail('invalid', 'the server at https://rpc.example said no')))).toEqual({ code: 'invalid', message: 'the answer does not have the declared shape' })
  })

  it('are not passed on under another code', async () => {
    expect(await told(failing('p', fail('unavailable', SEND_REFUSAL_WORDS.underpriced)))).toEqual(ROUTER_WORDS)
    expect(await told(failing('p', fail('limit', SEND_REFUSAL_WORDS.underpriced)))).toEqual({ code: 'limit', message: 'too many calls' })
  })
})

describe('the closed set of sentences a failure\'s words may be', () => {
  const SENTENCES = [CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, V2_RESOLVER_REFUSES_OWNER, OFFCHAIN_NOT_FOLLOWED, RECORD_NOT_AN_ACCOUNT, HASH_TYPE_REFUSAL_WORDS, ...KEEP_PAGE_WORDS]

  it('passes one sentence of the set as it is, read from text or from the error that carries it', () => {
    for (const sentence of SENTENCES) {
      expect(pageUnavailableText(sentence), sentence).toBe(sentence)
      expect(pageUnavailableWords(new Error(sentence)), sentence).toBe(sentence)
    }
  })

  it('drops any other text, a sentence with anything added to it or cut from it, and any value that is no text', () => {
    for (const given of [`${OFFCHAIN_NOT_FOLLOWED} `, ` ${OFFCHAIN_NOT_FOLLOWED}`, OFFCHAIN_NOT_FOLLOWED.slice(1), OFFCHAIN_NOT_FOLLOWED.toUpperCase(), 'the explorer is down', '', 7, null, undefined, { toString: () => OFFCHAIN_NOT_FOLLOWED }, [OFFCHAIN_NOT_FOLLOWED]]) {
      expect(pageUnavailableText(given), String(given)).toBeUndefined()
    }
  })

  it('is the set an integration\'s words are judged by, so a sentence of a log query or a refused send is no word of an unavailable call', () => {
    expect(pageUnavailableText(SEND_REFUSAL_WORDS.underpriced)).toBeUndefined()
  })
})
