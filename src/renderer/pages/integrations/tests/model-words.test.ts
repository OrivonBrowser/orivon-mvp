import { describe, expect, it } from 'vitest'
import type { ModelRowView } from '../../../../main/standards/models-view.js'
import {
  BILLING_WORDS, CHOICE_WORDS, CLAUDE_SHEET, EFFORT_WORDS, FALLBACK_WORDS, KEY_SHEET, LOCAL_SHEET, PLAN_SHEET, choiceGroupWords, claudeFoundWords, clockWords, countWords, defaultModelWords, healthWords, kindWords, modelsWords, movedWords,
  refusedWords, removeWords, usageWords
} from '../model-words.js'

const NOW = new Date(2026, 10, 6, 15, 30).getTime()
const at = (hour: number, minute: number, day = 6): number => new Date(2026, 10, day, hour, minute).getTime()

const row = (over: Partial<ModelRowView> = {}): ModelRowView => ({
  id: 'c1', kind: 'openai-compatible', kindLabel: 'OpenAI-compatible server', name: 'Home server', billing: 'none', local: true, on: true, position: 1, models: [], choice: { model: null, effort: null, modelListed: true, effortListed: true, defaultModel: '' }, state: 'connected', reason: '', words: '',
  calls: 0, inputTokens: 0, outputTokens: 0, ...over
})

describe('how a connection is doing', () => {
  it('says a connected one is connected', () => {
    expect(healthWords(row(), NOW)).toEqual({ tone: 'ok', words: 'Connected' })
  })

  it('says a key the service refused needs a new key, with the fixed words of why', () => {
    const words = healthWords(row({ kind: 'anthropic', state: 'needs-sign-in', reason: 'auth', words: 'The service did not accept the key.' }), NOW)
    expect(words).toEqual({ tone: 'danger', words: 'Needs a new key: The service did not accept the key.' })
  })

  it('says a plan or a Claude Code that is signed out needs a sign-in', () => {
    expect(healthWords(row({ kind: 'chatgpt-plan', state: 'needs-sign-in', reason: 'auth', words: 'Sign in again.' }), NOW).words).toBe('Needs sign-in: Sign in again.')
    expect(healthWords(row({ kind: 'claude-code', state: 'needs-sign-in', reason: 'auth' }), NOW).words).toBe('Needs sign-in')
  })

  it('says a spent plan is at its usage limit and when Orivon asks again, never when it lifts', () => {
    const words = healthWords(row({ kind: 'chatgpt-plan', billing: 'subscription', state: 'usage-limit', reason: 'usage-limit', retryAt: at(15, 40) }), NOW)
    expect(words.tone).toBe('warn')
    expect(words.words).toBe('Usage limit reached. Orivon does not know when it lifts and asks again at 15:40.')
  })

  it('says a spent connection is asked again with the next call when no time stands or the time has passed', () => {
    expect(healthWords(row({ state: 'usage-limit', reason: 'usage-limit' }), NOW).words).toBe('Usage limit reached. Orivon asks again with the next call.')
    expect(healthWords(row({ billing: 'subscription', state: 'usage-limit', reason: 'usage-limit', retryAt: NOW - 60_000 }), NOW).words).toBe('Usage limit reached. Orivon asks again with the next call.')
  })

  it('says a failing one has been failing since a time, and why in the fixed words', () => {
    const words = healthWords(row({ state: 'failing', reason: 'connection', words: 'The service could not be reached.', since: at(9, 5) }), NOW)
    expect(words).toEqual({ tone: 'danger', words: 'Failing since 09:05: The service could not be reached.' })
    expect(healthWords(row({ state: 'failing', reason: 'timeout' }), NOW).words).toBe('Failing')
  })

  it('says a row turned off in Network nodes is turned off, whatever its health', () => {
    expect(healthWords(row({ on: false, state: 'failing', reason: 'connection', since: at(9, 5) }), NOW)).toEqual({ tone: 'idle', words: 'Turned off in Network nodes' })
  })

  it('puts the date before the time of a moment that is not today', () => {
    expect(clockWords(at(9, 5), NOW)).toBe('09:05')
    expect(clockWords(at(23, 59, 5), NOW)).toBe('2026-11-05 23:59')
  })
})

describe('how a connection is paid', () => {
  it('has a word and a sentence for each way', () => {
    expect(BILLING_WORDS.subscription.label).toBe('Subscription')
    expect(BILLING_WORDS['per-request'].label).toBe('Per request')
    expect(BILLING_WORDS.none.label).toBe('No charge')
    for (const each of Object.values(BILLING_WORDS)) expect(each.detail).toMatch(/\.$/)
  })

  it('puts the kind, the billing and where it runs on one line', () => {
    expect(kindWords(row())).toBe('OpenAI-compatible server · No charge · reached directly on this computer or a home network')
    expect(kindWords(row({ kind: 'anthropic', kindLabel: 'Anthropic', billing: 'per-request', local: false }))).toBe('Anthropic · Per request')
    expect(kindWords(row({ kind: 'claude-code', kindLabel: 'Your Claude Code', billing: 'subscription', program: { version: '2.1.0', plan: 'max', modelsFrom: 'detected', modelsFallback: '' } }))).toBe('Your Claude Code · Subscription · version 2.1.0')
    expect(kindWords(row({ kind: 'claude-code', kindLabel: 'Your Claude Code', billing: 'subscription', program: { version: '', plan: '', modelsFrom: 'not-asked', modelsFallback: '' } }))).toBe('Your Claude Code · Subscription · on this computer')
  })
})

describe('what a connection offers and used', () => {
  it('names the first three models and counts the rest', () => {
    const models = (count: number): ModelRowView['models'] => Array.from({ length: count }, (_, at) => ({ id: `m${String(at)}`, name: `Model ${String(at)}`, description: '', effortLevels: [] }))
    expect(modelsWords([])).toBe('No models listed')
    expect(modelsWords(models(2))).toBe('Model 0, Model 1')
    expect(modelsWords(models(3))).toBe('Model 0, Model 1, Model 2')
    expect(modelsWords(models(7))).toBe('Model 0, Model 1, Model 2 and 4 more')
  })

  it('counts the calls and tokens of today, with separators that do not depend on the language', () => {
    expect(usageWords({ calls: 0, inputTokens: 0, outputTokens: 0 })).toBe('No calls today')
    expect(usageWords({ calls: 1, inputTokens: 12, outputTokens: 3 })).toBe('1 call today, 12 tokens in and 3 out')
    expect(usageWords({ calls: 1200, inputTokens: 1_234_567, outputTokens: 89_000 })).toBe('1,200 calls today, 1,234,567 tokens in and 89,000 out')
    expect(countWords(999)).toBe('999')
    expect(countWords(1000)).toBe('1,000')
  })
})

describe('what removing drops', () => {
  it('says what a key, a server, the plan and the person\'s Claude Code each lose', () => {
    expect(removeWords({ kind: 'anthropic', name: 'Anthropic' })).toContain('deletes its key from this computer')
    expect(removeWords({ kind: 'ollama', name: 'Ollama' })).toContain('deletes its address and any key')
    expect(removeWords({ kind: 'chatgpt-plan', name: 'ChatGPT plan' })).toContain('signs this browser out of your ChatGPT plan')
    const claude = removeWords({ kind: 'claude-code', name: 'Claude Code' })
    expect(claude).toContain('Your Claude Code itself is not touched')
    for (const kind of ['anthropic', 'ollama', 'chatgpt-plan', 'claude-code'] as const) expect(removeWords({ kind, name: 'X' })).toContain('place in the order')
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

  it('say the sign-in is the service\'s own page and what to do when it does not finish', () => {
    expect(PLAN_SHEET.how).toMatch(/never your password/)
    expect(PLAN_SHEET.fails).toMatch(/press the button again/)
  })

  it('say Claude Code runs under the person\'s own plan and that the responsibility is theirs', () => {
    expect(CLAUDE_SHEET.how).toMatch(/your own Claude Code, under your plan/i)
    expect(CLAUDE_SHEET.terms).toMatch(/responsibility/)
  })

  it('say the fallback may cost money', () => {
    expect(FALLBACK_WORDS).toMatch(/can cost money/)
  })

  it('say what the check of Claude Code found, or why it did not pass', () => {
    expect(claudeFoundWords({ ok: true, words: '', version: '2.1.0', plan: 'max' })).toBe('Found Claude Code 2.1.0 signed in with your Max plan.')
    expect(claudeFoundWords({ ok: true, words: '', version: '2.1.0', plan: '' })).toBe('Found Claude Code 2.1.0.')
    expect(claudeFoundWords({ ok: false, words: 'Claude Code was not found.', version: '', plan: '' })).toBe('Claude Code was not found.')
  })
})

describe('a move and a refusal', () => {
  it('tells a screen reader the new place', () => {
    expect(movedWords('Anthropic', 1, 3)).toBe('Anthropic is now first')
    expect(movedWords('Anthropic', 2, 3)).toBe('Anthropic is now 2 of 3')
  })

  it('puts a refusal in the words main fixed, and otherwise in plain ones', () => {
    expect(refusedWords({ reason: 'bad-key', words: 'That key cannot be used here.' })).toBe('That key cannot be used here.')
    expect(refusedWords({ reason: 'invalid-request' })).toMatch(/not a request/)
    expect(refusedWords({ reason: 'x' })).toBe('It did not work.')
    expect(refusedWords(undefined)).toBe('Nothing answered. Try again.')
  })
})

describe('the words of the choice of a model and an effort', () => {
  it('names each level of effort, lowest first', () => {
    expect(Object.entries(EFFORT_WORDS)).toEqual([['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']])
  })

  it('says a higher effort thinks longer and uses more of the plan or key, and what each gone choice means', () => {
    expect(CHOICE_WORDS.effortHelp).toBe('A higher effort thinks longer and uses more of the plan or key.')
    expect(CHOICE_WORDS.modelStale).toMatch(/no longer offered.*default/)
    expect(CHOICE_WORDS.effortStale).toMatch(/not offered.*default/)
  })

  it('words the first option of the model list: Default, and the model it stands for unless that is itself called Default', () => {
    expect(defaultModelWords('Opus 5.5')).toBe('Default (Opus 5.5)')
    expect(defaultModelWords('Default (recommended)')).toBe('Default (recommended)')
    expect(defaultModelWords('default')).toBe('default')
    expect(defaultModelWords('Defaulted model')).toBe('Default (Defaulted model)')
    expect(defaultModelWords('  ')).toBe('Default')
  })

  it('names the group of a row’s selects for a screen reader', () => {
    expect(choiceGroupWords('Claude Code')).toBe('Model and effort for Claude Code')
  })
})
