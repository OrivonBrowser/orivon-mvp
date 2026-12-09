import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, V2_RESOLVER_REFUSES_OWNER } from '../../../packages/ens/records/manager-words.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import { RECORD_NOT_AN_ACCOUNT } from '../../../protocols/resolution/pay-to-words.js'
import { KEEP_PAGE_WORDS } from '../../../protocols/verifier-host/keep-words.js'
import { HASH_TYPE_REFUSAL_WORDS } from '../../../wallet/btc/psbt-inspect.js'
import { SEND_REFUSAL_REASONS } from '../../../packages/helios/integration/light-client/send-refusal.js'
import { LOG_RANGE_LARGE_WORDS, LOG_RANGE_SLOW_WORDS, LOG_RANGE_WORDS, ADDRESS_AWAITS_WORDS, SEND_REFUSAL_WORDS, isPageWords, pageInvalidWords } from '../page-words.js'
import { failedSaying, wordsSaid } from '../failure-words.js'
import { failedWith } from '../builtin-providers/environment.js'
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
const BROWSER_WORDS = [CANNOT_JUDGE_RESOLVER, CANNOT_READ_RESOLVER, CANNOT_READ_OWNER, CANNOT_FIND_RESOLVER, V2_RESOLVER_REFUSES_OWNER, OFFCHAIN_NOT_FOLLOWED, RECORD_NOT_AN_ACCOUNT, HASH_TYPE_REFUSAL_WORDS, ...KEEP_PAGE_WORDS]

describe('what the router tells the asker of an unavailable call', () => {
  it.each(BROWSER_WORDS)('says the words %# of a provider that made its error with failedSaying, as they are', async (words) => {
    expect(await told(failing('p', failedSaying(words)))).toEqual({ code: 'unavailable', message: words })
  })

  it('judges no text: any words the provider said are told', async () => {
    expect(await told(failing('p', failedSaying('Some resolver: it is down')))).toEqual({ code: 'unavailable', message: 'Some resolver: it is down' })
  })

  it('gives an unavailable that only carries a sentence in its message the one wording every unavailable has, whatever the sentence is', async () => {
    for (const words of [...BROWSER_WORDS, 'https://rpc.example/key-1234 refused']) expect(await told(failing('p', fail('unavailable', words))), words).toEqual(ROUTER_WORDS)
  })

  it('is what a provider of the browser says through failedWith, for an unavailable and no other code', async () => {
    const through = (code: 'unavailable' | 'invalid' | 'limit') => failing('p', (() => { try { return failedWith(code, CANNOT_JUDGE_RESOLVER) } catch (error) { return error as Error } })())
    expect(await told(through('unavailable'))).toEqual({ code: 'unavailable', message: CANNOT_JUDGE_RESOLVER })
    expect(await told(through('invalid'))).toEqual({ code: 'invalid', message: 'the answer does not have the declared shape' })
    expect(await told(through('limit'))).toEqual({ code: 'limit', message: 'too many calls' })
  })

  it('does not pass the words on under another code', async () => {
    expect(await told(failing('p', fail('invalid', CANNOT_JUDGE_RESOLVER)))).toEqual({ code: 'invalid', message: 'the answer does not have the declared shape' })
    expect(await told(failing('p', fail('limit', CANNOT_JUDGE_RESOLVER)))).toEqual({ code: 'limit', message: 'too many calls' })
  })

  it.each(['timeout', 'invalid', 'limit'] as const)('says the words of a provider that ended the call with %s by failedSaying, under that code, and ends the walk', async (code) => {
    expect(await told(failing('p', failedSaying('Some node: it said why', code)), failing('q', fail('unavailable', 'x')))).toEqual({ code, message: 'Some node: it said why' })
  })

  it('does not say words under a code of another failure: the words of an unavailable stay with it, and an error that only carries a code has the wording of the code', async () => {
    expect(await told(failing('p', failedSaying('Some node: it said why')), failing('q', fail('unavailable', 'x')))).toEqual(ROUTER_WORDS)
    expect(await told(failing('p', fail('timeout', 'Some node: it said why')))).toEqual({ code: 'timeout', message: 'the call took too long' })
  })

  it('says the words of the last provider asked: they are not kept from one that answered before it', async () => {
    const words = failing('words', failedSaying(CANNOT_READ_OWNER))
    const plain = failing('plain', fail('unavailable', 'x'))
    expect(await told(words, plain)).toEqual(ROUTER_WORDS)
    expect(await told(plain, words)).toEqual({ code: 'unavailable', message: CANNOT_READ_OWNER })
  })
})

describe('the words an error was made to say', () => {
  it('are read from the error failedSaying made and from no other value', () => {
    expect(wordsSaid(failedSaying(OFFCHAIN_NOT_FOLLOWED))).toBe(OFFCHAIN_NOT_FOLLOWED)
    for (const given of [fail('unavailable', OFFCHAIN_NOT_FOLLOWED), new Error(OFFCHAIN_NOT_FOLLOWED), OFFCHAIN_NOT_FOLLOWED, null, undefined, { message: OFFCHAIN_NOT_FOLLOWED }]) expect(wordsSaid(given)).toBeUndefined()
  })
})

describe('the closed words a provider may give a page', () => {
  it('are the log range words and the reason of a refused send, exactly, and no other text', () => {
    for (const words of [LOG_RANGE_WORDS, LOG_RANGE_SLOW_WORDS, LOG_RANGE_LARGE_WORDS, ...Object.values(SEND_REFUSAL_WORDS)]) expect(isPageWords(words), words).toBe(true)
    for (const given of [`${LOG_RANGE_WORDS} `, `Node: ${LOG_RANGE_WORDS}`, ADDRESS_AWAITS_WORDS, '', undefined, 7, null]) expect(isPageWords(given), String(given)).toBe(false)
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
