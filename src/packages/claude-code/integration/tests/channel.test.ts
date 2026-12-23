import { describe, expect, it } from 'vitest'
import { act, serveChannel } from '../channel.js'
import type { PageMessage } from '../channel.js'
import { createClaudeProvider } from '../provider.js'
import { createSettings } from '../settings.js'
import { fakeNative } from '../../tests/fake-native.js'
import { effortChoices, modelChoices, statusWords } from '../../gui/view.js'

const MODELS = [{ value: 'default', displayName: 'Default', supportsEffort: true, supportedEffortLevels: ['low', 'high'] }, { value: 'haiku', displayName: 'Haiku' }]

async function withRig (run: (r: { provider: ReturnType<typeof createClaudeProvider>, settings: ReturnType<typeof createSettings> }) => Promise<void>): Promise<void> {
  const fake = fakeNative({ models: MODELS })
  const held = new Map<string, string>()
  const settings = createSettings({ getItem: (key) => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value) }, removeItem: (key) => { held.delete(key) } })
  const provider = createClaudeProvider({ native: fake.native, settings, host: { refusal: (words) => new Error(words), limit: (words) => new Error(words), condition: () => {} }, now: Date.now, changed: () => {} })
  try {
    await run({ provider, settings })
  } finally {
    await provider.manager.endAll()
    await fake.dispose()
  }
}

describe('what the package\'s page asks', () => {
  it('gets the state with the program\'s models, and a sentence that says who is signed in', async () => {
    await withRig(async ({ provider, settings }) => {
      const posted: PageMessage[] = []
      let listener: (event: { readonly data: unknown }) => void = () => {}
      serveChannel(provider, settings, { postMessage: (message) => { posted.push(message) }, addEventListener: (_type, run) => { listener = run } })
      listener({ data: { id: 'a', type: 'state' } })
      await expect.poll(() => posted.length).toBe(1)
      const state = posted[0]?.state as PageMessage['state']
      expect(statusWords(state, Date.now())).toBe('Signed in with a Claude max plan. Claude Code 2.1.296.')
      expect(modelChoices(state).map((choice) => choice.value)).toEqual(['', 'haiku'])
      expect(effortChoices(state).map((choice) => choice.value)).toEqual(['', 'low', 'high'])
    })
  })

  it('keeps a choice only when the program offers it, and ignores what is not an ask', async () => {
    await withRig(async ({ provider, settings }) => {
      expect(await act(provider, settings, { type: 'choose', model: 'gpt-9' })).toBe(false)
      expect(await act(provider, settings, { type: 'choose', effort: 'max' })).toBe(false)
      expect(await act(provider, settings, { type: 'choose', model: 'haiku', effort: 'low' })).toBe(false)
      expect(await act(provider, settings, { type: 'choose' })).toBe(false)
      expect(await act(provider, settings, { type: 'paid', on: 'yes' })).toBe(false)
      expect(await act(provider, settings, { type: 'run', program: 'sh' })).toBe(false)
      expect([settings.model(), settings.effort(), settings.paid()]).toEqual([undefined, undefined, false])
      expect(await act(provider, settings, { type: 'choose', effort: 'high' })).toBe(true)
      expect(await act(provider, settings, { type: 'paid', on: true })).toBe(true)
      expect([settings.effort(), settings.paid()]).toEqual(['high', true])
    })
  })
})
