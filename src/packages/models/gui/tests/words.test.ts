import { describe, expect, it } from 'vitest'
import { BILLING_WORDS, CHOICE_WORDS, EFFORT_WORDS, FALLBACK_WORDS, KEY_SHEET, LOCAL_SHEET, PLAN_SHEET, choiceGroupWords, clockWords, countWords, defaultModelWords, healthWords, kindWords, modelsWords, movedLines, movedWords, refusedWords, removeWords, usageWords } from '../words.js'
import { NOW, row } from './support.js'

const at = (hour: number, minute: number, day = 6): number => new Date(2026, 10, day, hour, minute).getTime()
const server = (over: Parameters<typeof row>[1] = {}): ReturnType<typeof row> => row('c1', { kind: 'openai-compatible', kindLabel: 'OpenAI-compatible server', billing: 'none', local: true, ...over })

describe('what the move of an earlier version leaves to say', () => {
  it('names the connections turned off, why, and how to use one now; nothing when there is nothing to say', () => {
    expect(movedLines({ off: [], tied: [] })).toEqual([])
    const [line, ...rest] = movedLines({ off: ['My key', 'OpenRouter'], tied: [] })
    expect(rest).toEqual([])
    expect(line).toBe('Orivon turned off My key, OpenRouter so that you are not billed: your Claude plan used to answer first, and it answers again only once you add the Claude Code package. To use one now, press “Turn on” on its row.')
    expect(movedLines({ off: ['My key'], tied: [] })[0]).toContain('To use it now, press “Turn on”')
  })

  it('says once for each integration that asked one connection alone that it now asks them all, naming both', () => {
    expect(movedLines({ off: [], tied: [{ asker: 'AI agent', connection: 'Home server' }] })).toEqual(['AI agent used to ask only Home server. Now it asks every connection here that is on, in this order, so what it sends can reach another service. Turn off the ones it must not use.'])
  })
})

describe('how a connection is doing', () => {
  it('says a connected one is connected', () => {
    expect(healthWords(server(), NOW)).toEqual({ tone: 'ok', words: 'Connected' })
  })

  it('says a key the service refused needs a new key, and a signed-out plan needs a sign-in, with the fixed words of why', () => {
    expect(healthWords(row('k', { state: 'needs-sign-in', reason: 'auth', words: 'The service did not accept the key.' }), NOW)).toEqual({ tone: 'danger', words: 'Needs a new key: The service did not accept the key.' })
    expect(healthWords(row('p', { kind: 'chatgpt-plan', state: 'needs-sign-in', reason: 'auth', words: 'Sign in again.' }), NOW).words).toBe('Needs sign-in: Sign in again.')
    expect(healthWords(row('p', { kind: 'chatgpt-plan', state: 'needs-sign-in', reason: 'auth' }), NOW).words).toBe('Needs sign-in')
  })

  it('says a spent plan is at its usage limit and when Orivon asks again, never when it lifts', () => {
    expect(healthWords(row('p', { kind: 'chatgpt-plan', billing: 'subscription', state: 'usage-limit', reason: 'usage-limit', retryAt: at(15, 40) }), NOW))
      .toEqual({ tone: 'warn', words: 'Usage limit reached. Orivon does not know when it lifts and asks again at 15:40.' })
  })

  it('says a spent connection is asked again with the next call when no time stands or the time has passed', () => {
    expect(healthWords(row('k', { state: 'usage-limit', reason: 'usage-limit' }), NOW).words).toBe('Usage limit reached. Orivon asks again with the next call.')
    expect(healthWords(row('k', { state: 'usage-limit', reason: 'usage-limit', retryAt: NOW - 60_000 }), NOW).words).toBe('Usage limit reached. Orivon asks again with the next call.')
  })

  it('says a failing one has been failing since a time, and why in the fixed words', () => {
    expect(healthWords(row('k', { state: 'failing', reason: 'connection', words: 'The service could not be reached.', since: at(9, 5) }), NOW)).toEqual({ tone: 'danger', words: 'Failing since 09:05: The service could not be reached.' })
    expect(healthWords(row('k', { state: 'failing', reason: 'timeout' }), NOW).words).toBe('Failing')
  })

  it('says a connection that is off is turned off, whatever its health', () => {
    expect(healthWords(row('k', { on: false, state: 'failing', reason: 'connection', since: at(9, 5) }), NOW)).toEqual({ tone: 'idle', words: 'Turned off' })
  })

  it('puts the date before the time of a moment that is not today', () => {
    expect(clockWords(at(9, 5), NOW)).toBe('09:05')
    expect(clockWords(at(23, 59, 5), NOW)).toBe('2026-11-05 23:59')
  })
})

describe('how a connection is paid, what it offers and what it used', () => {
  it('has a word and a sentence for each way of paying', () => {
    expect(Object.values(BILLING_WORDS).map((each) => each.label)).toEqual(['Subscription', 'Per request', 'No charge'])
    for (const each of Object.values(BILLING_WORDS)) expect(each.detail).toMatch(/\.$/)
  })

  it('puts the kind, the billing and where it runs on one line', () => {
    expect(kindWords(server())).toBe('OpenAI-compatible server · No charge · reached directly on this computer or a home network')
    expect(kindWords(row('a'))).toBe('Anthropic · Per request')
  })

  it('names the first three models and counts the rest', () => {
    const models = (count: number): Array<{ name: string }> => Array.from({ length: count }, (_, index) => ({ name: `Model ${String(index)}` }))
    expect(modelsWords([])).toBe('No models listed')
    expect(modelsWords(models(3))).toBe('Model 0, Model 1, Model 2')
    expect(modelsWords(models(7))).toBe('Model 0, Model 1, Model 2 and 4 more')
  })

  it('counts the calls and tokens of today, with separators that do not depend on the language', () => {
    expect(usageWords({ calls: 0, inputTokens: 0, outputTokens: 0 })).toBe('No calls today')
    expect(usageWords({ calls: 1, inputTokens: 12, outputTokens: 3 })).toBe('1 call today, 12 tokens in and 3 out')
    expect(usageWords({ calls: 1200, inputTokens: 1_234_567, outputTokens: 89_000 })).toBe('1,200 calls today, 1,234,567 tokens in and 89,000 out')
    expect([countWords(999), countWords(1000)]).toEqual(['999', '1,000'])
  })
})

describe('what removing drops', () => {
  it('says what a key, a server and the plan each lose, and the place in the order', () => {
    expect(removeWords({ kind: 'anthropic', name: 'Anthropic' })).toContain('deletes its key from this computer')
    expect(removeWords({ kind: 'ollama', name: 'Ollama' })).toContain('deletes its address and any key')
    expect(removeWords({ kind: 'chatgpt-plan', name: 'ChatGPT plan' })).toContain('signs this browser out of your ChatGPT plan')
    for (const kind of ['anthropic', 'ollama', 'chatgpt-plan'] as const) expect(removeWords({ kind, name: 'X' })).toContain('place in the order')
  })
})

describe('the sheets', () => {
  it('say before asking that a key is kept encrypted, never shown again and never given to a site', () => {
    expect(KEY_SHEET.how).toMatch(/never shown again/)
    expect(KEY_SHEET.how).toMatch(/never given to a site/)
  })

  it('say a server is reached directly from this computer, through no tunnel', () => {
    expect(LOCAL_SHEET.how).toMatch(/directly/)
    expect(LOCAL_SHEET.how).toMatch(/never goes through your tunnel/)
  })

  it('say the sign-in is the service\'s own page and what to do when it does not finish, and that paying per request may cost money', () => {
    expect(PLAN_SHEET.how).toMatch(/never your password/)
    expect(PLAN_SHEET.fails).toMatch(/Press Cancel and start again/)
    expect(FALLBACK_WORDS).toMatch(/can cost money/)
  })
})

describe('a move, a refusal and the choice', () => {
  it('tells a screen reader the new place', () => {
    expect(movedWords('Anthropic', 1, 3)).toBe('Anthropic is now first')
    expect(movedWords('Anthropic', 2, 3)).toBe('Anthropic is now 2 of 3')
  })

  it('puts a refusal in the words the host fixed, and otherwise in plain ones', () => {
    expect(refusedWords({ reason: 'bad-key', words: 'That key cannot be used here.' })).toBe('That key cannot be used here.')
    expect(refusedWords({ reason: 'invalid-request' })).toMatch(/not a request/)
    expect(refusedWords({ reason: 'x' })).toBe('It did not work.')
    expect(refusedWords(undefined)).toBe('Nothing answered. Try again.')
  })

  it('names each level of effort, lowest first, and words what a gone choice means', () => {
    expect(Object.entries(EFFORT_WORDS)).toEqual([['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']])
    expect(CHOICE_WORDS.modelStale).toMatch(/no longer offered.*default/)
    expect(CHOICE_WORDS.effortStale).toMatch(/not offered.*default/)
    expect(choiceGroupWords('Work key')).toBe('Model and effort for Work key')
  })

  it('words the first option of the model list: Default, and the model it stands for unless that is itself called Default', () => {
    expect(defaultModelWords('Opus 5.5')).toBe('Default (Opus 5.5)')
    expect(defaultModelWords('default')).toBe('default')
    expect(defaultModelWords('Defaulted model')).toBe('Default (Defaulted model)')
    expect(defaultModelWords('  ')).toBe('Default')
  })
})
