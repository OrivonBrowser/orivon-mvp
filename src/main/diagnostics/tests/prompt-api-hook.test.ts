// What a report says of `LanguageModel`: counts of words a tab's preload sent, and nothing a word could be made to carry.
import { beforeEach, describe, expect, it } from 'vitest'
import { PROMPT_API_COUNT_CHANNEL } from '../../channels.js'
import { PROMPT_API_WORDS, notePromptApi, promptApiReading, resetPromptApiReading, setWebsiteLookup } from '../prompt-api-hook.js'
import { registerPromptApiIpc } from '../prompt-api-ipc.js'

const NOTHING = { sessions: 0, refused: { declined: 0, needsClick: 0 }, prompts: { answered: 0, quota: 0, budget: 0, failed: 0, aborted: 0 } }
const frameOf = (origin: string): unknown => ({ senderFrame: { url: `${origin}/page`, origin } })

beforeEach(() => { resetPromptApiReading(); setWebsiteLookup(() => false) })

describe('the Prompt API counts of a report', () => {
  it('start at nothing', () => {
    expect(promptApiReading()).toEqual({ ...NOTHING, websites: NOTHING })
  })

  it('count a session and each way a prompt ended, one at a time', () => {
    for (const word of ['session', 'session', 'answered', 'answered', 'answered', 'quota', 'budget', 'failed', 'aborted']) notePromptApi(word)
    expect(promptApiReading()).toMatchObject({ sessions: 2, prompts: { answered: 3, quota: 1, budget: 1, failed: 1, aborted: 1 } })
  })

  it('count the two ways a session is refused before any prompt, so a site that does nothing can be told from one nobody answered', () => {
    for (const word of ['declined', 'declined', 'needs-click']) notePromptApi(word)
    expect(promptApiReading()).toMatchObject({ sessions: 0, refused: { declined: 2, needsClick: 1 } })
  })

  it('keep a website\'s words in the total and again under websites, and a Web3site\'s only in the total', () => {
    for (const word of ['session', 'answered', 'declined']) notePromptApi(word, true)
    for (const word of ['session', 'session', 'answered', 'needs-click']) notePromptApi(word)
    const reading = promptApiReading()
    expect(reading).toMatchObject({ sessions: 3, refused: { declined: 1, needsClick: 1 }, prompts: { answered: 2 } })
    expect(reading.websites).toEqual({ sessions: 1, refused: { declined: 1, needsClick: 0 }, prompts: { answered: 1, quota: 0, budget: 0, failed: 0, aborted: 0 } })
  })

  it('drop anything that is not one of the words, so a message cannot add a key, a site or a content to the report', () => {
    for (const value of ['__proto__', 'constructor', 'toString', 'https://site.example', { word: 'session' }, ['session'], 3, null, undefined, 'SESSION']) notePromptApi(value)
    expect(promptApiReading()).toEqual({ ...NOTHING, websites: NOTHING })
    expect(Object.keys(promptApiReading())).toEqual(['sessions', 'refused', 'prompts', 'websites'])
    expect(Object.keys(promptApiReading().websites)).toEqual(['sessions', 'refused', 'prompts'])
  })

  it('keep a name for each word the preload sends, and no others', () => {
    expect([...PROMPT_API_WORDS]).toEqual(['session', 'answered', 'quota', 'budget', 'failed', 'aborted', 'declined', 'needs-click'])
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

  it('counts a word from a page that is no registered site as a website\'s, and one from a registered site as a Web3site\'s', () => {
    const listeners = new Map<string, (event: unknown, raw: unknown) => void>()
    registerPromptApiIpc({ ipc: { on: (channel, listener) => { listeners.set(channel, listener) } } })
    const count = listeners.get(PROMPT_API_COUNT_CHANNEL)
    setWebsiteLookup((origin) => origin !== 'https://app.example')
    count?.(frameOf('https://shop.example'), 'answered')
    count?.(frameOf('https://app.example'), 'answered')
    expect(promptApiReading().prompts.answered).toBe(2)
    expect(promptApiReading().websites.prompts.answered).toBe(1)
  })

  it('counts a word from a frame that names no origin as a website\'s, for a Web3site always has one', () => {
    const listeners = new Map<string, (event: unknown, raw: unknown) => void>()
    registerPromptApiIpc({ ipc: { on: (channel, listener) => { listeners.set(channel, listener) } } })
    const count = listeners.get(PROMPT_API_COUNT_CHANNEL)
    count?.({}, 'session')
    count?.({ senderFrame: { url: 'about:blank', origin: 'null' } }, 'session')
    expect(promptApiReading().sessions).toBe(2)
    expect(promptApiReading().websites.sessions).toBe(2)
  })

  it('counts, and reads no origin out of the word, when the lookup throws', () => {
    const listeners = new Map<string, (event: unknown, raw: unknown) => void>()
    registerPromptApiIpc({ ipc: { on: (channel, listener) => { listeners.set(channel, listener) } } })
    setWebsiteLookup(() => { throw new Error('no broker') })
    expect(() => listeners.get(PROMPT_API_COUNT_CHANNEL)?.(frameOf('https://shop.example'), 'answered')).not.toThrow()
    expect(promptApiReading().prompts.answered).toBe(1)
  })
})
