// What a report says of `LanguageModel`: counts of words a tab's preload sent, and nothing a word could be made to carry.
import { beforeEach, describe, expect, it } from 'vitest'
import { PROMPT_API_COUNT_CHANNEL } from '../../channels.js'
import { PROMPT_API_WORDS, notePromptApi, promptApiReading, resetPromptApiReading } from '../prompt-api-hook.js'
import { registerPromptApiIpc } from '../prompt-api-ipc.js'

beforeEach(resetPromptApiReading)

describe('the Prompt API counts of a report', () => {
  it('start at nothing', () => {
    expect(promptApiReading()).toEqual({ sessions: 0, prompts: { answered: 0, quota: 0, budget: 0, failed: 0, aborted: 0 } })
  })

  it('count a session and each way a prompt ended, one at a time', () => {
    for (const word of ['session', 'session', 'answered', 'answered', 'answered', 'quota', 'budget', 'failed', 'aborted']) notePromptApi(word)
    expect(promptApiReading()).toEqual({ sessions: 2, prompts: { answered: 3, quota: 1, budget: 1, failed: 1, aborted: 1 } })
  })

  it('drop anything that is not one of the words, so a message cannot add a key, a site or a content to the report', () => {
    for (const value of ['__proto__', 'constructor', 'toString', 'https://site.example', { word: 'session' }, ['session'], 3, null, undefined, 'SESSION']) notePromptApi(value)
    expect(promptApiReading()).toEqual({ sessions: 0, prompts: { answered: 0, quota: 0, budget: 0, failed: 0, aborted: 0 } })
    expect(Object.keys(promptApiReading())).toEqual(['sessions', 'prompts'])
  })

  it('keep a name for each word the preload sends, and no others', () => {
    expect([...PROMPT_API_WORDS]).toEqual(['session', 'answered', 'quota', 'budget', 'failed', 'aborted'])
  })
})

describe('the channel a tab\'s preload counts on', () => {
  it('listens on its own channel and counts a word', () => {
    const listeners = new Map<string, (event: unknown, raw: unknown) => void>()
    registerPromptApiIpc({ ipc: { on: (channel, listener) => { listeners.set(channel, listener) } } })
    expect([...listeners.keys()]).toEqual([PROMPT_API_COUNT_CHANNEL])
    listeners.get(PROMPT_API_COUNT_CHANNEL)?.({}, 'answered')
    listeners.get(PROMPT_API_COUNT_CHANNEL)?.({}, { site: 'https://x.example' })
    expect(promptApiReading().prompts.answered).toBe(1)
  })
})
