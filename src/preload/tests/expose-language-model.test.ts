// What the isolated world hands `LanguageModel`'s core: the same round trips `orivon.use` makes, the click read where the page cannot change it, and
// words for the report. The install is gated on a secure context, not on what the site is.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sent = vi.hoisted(() => ({ requests: [] as unknown[], calls: [] as unknown[], streams: [] as unknown[], counted: [] as unknown[], installs: [] as unknown[] }))

vi.mock('electron', () => ({
  contextBridge: { executeInMainWorld: (job: unknown) => { sent.installs.push(job) } },
  ipcRenderer: { send: (channel: string, word: unknown) => { sent.counted.push([channel, word]) } }
}))
vi.mock('../surface/use.js', () => ({
  useRequestBridge: async (...args: unknown[]) => { sent.requests.push(args); return [null] },
  useCallBridge: async (...args: unknown[]) => { sent.calls.push(args); return [] },
  useStreamBridge: (...args: unknown[]) => { sent.streams.push(args); return { next: async () => ({ done: true, value: {} }), cancel: () => {} } }
}))

const { exposeLanguageModel, languageModelEnv } = await import('../expose-language-model.js')

beforeEach(() => {
  for (const list of Object.values(sent)) list.length = 0
  vi.stubGlobal('navigator', { userActivation: { isActive: true } })
})

describe('the browser as the core of LanguageModel reaches it', () => {
  it('asks use.request for the one group of LLM_0_1, asking the person only when told to', async () => {
    await languageModelEnv.request(false)
    await languageModelEnv.request(true)
    expect(sent.requests).toEqual([[['LLM_0_1'], ['respond'], false], [['LLM_0_1'], ['respond'], true]])
  })

  it('calls models and opens respond as streams, for LLM_0_1 and for nothing the core names itself', async () => {
    await languageModelEnv.call('models', [])
    languageModelEnv.stream({ model: 'm', input: [] })
    expect(sent.calls).toEqual([['LLM_0_1', 'models', []]])
    expect(sent.streams).toEqual([['LLM_0_1', 'respond', [{ model: 'm', input: [] }]]])
  })

  it('reads the click in this world, and a page with none has none', () => {
    expect(languageModelEnv.activated()).toBe(true)
    vi.stubGlobal('navigator', { userActivation: { isActive: false } })
    expect(languageModelEnv.activated()).toBe(false)
    vi.stubGlobal('navigator', {})
    expect(languageModelEnv.activated()).toBe(false)
  })

  it('sends main one word on the report\'s channel', () => {
    languageModelEnv.count('answered')
    expect(sent.counted).toEqual([['orivon-prompt-api-count', 'answered']])
  })
})

/** Runs the install as a page in `secure` (or in a world that does not say) would, with the tab's launch flags as given. */
function installIn (secure: boolean | undefined, flags: readonly string[]): void {
  vi.stubGlobal('process', { ...process, argv: [...process.argv.filter((argument) => argument !== '--orivon-app-tab'), ...flags] })
  if (secure !== undefined) vi.stubGlobal('isSecureContext', secure)
  try {
    exposeLanguageModel()
  } finally {
    vi.unstubAllGlobals()
  }
}

describe('where LanguageModel is installed', () => {
  it('in a secure page of a registered site\'s tab, with the core', () => {
    installIn(true, ['--orivon-app-tab'])
    expect(sent.installs).toHaveLength(1)
    expect((sent.installs[0] as { func: { name: string } }).func.name).toBe('installLanguageModel')
  })

  it('in a secure page of an ordinary website too: the tab flag is not what decides', () => {
    installIn(true, [])
    expect(sent.installs).toHaveLength(1)
    expect((sent.installs[0] as { func: { name: string } }).func.name).toBe('installLanguageModel')
  })

  it('in no page that is not a secure context, flag or no flag: the Prompt API is a secure-context interface, and such a page\'s script can be written by anyone on the way to it', () => {
    installIn(false, ['--orivon-app-tab'])
    installIn(false, [])
    expect(sent.installs).toEqual([])
  })

  it('in no world that does not say it is secure', () => {
    installIn(undefined, [])
    installIn(undefined, ['--orivon-app-tab'])
    expect(sent.installs).toEqual([])
  })
})
