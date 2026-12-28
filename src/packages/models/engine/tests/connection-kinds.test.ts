import { describe, expect, it } from 'vitest'
import { CONNECTION_KINDS, KINDS, keyNeeded } from '../connection-kinds.js'

describe('the kinds of connection', () => {
  it('has a hosted address, https, for every service that is only reached at one', () => {
    for (const kind of CONNECTION_KINDS) {
      const { address } = KINDS[kind]
      if (address !== undefined) expect(address).toMatch(/^https:\/\/[a-z.]+(\/[a-z0-9/]+)?$/)
    }
    expect(KINDS.openai.address).toBe('https://api.openai.com/v1')
    expect(KINDS.anthropic.address).toBe('https://api.anthropic.com')
    expect(KINDS.xai.address).toBe('https://api.x.ai/v1')
    expect(KINDS.openrouter.address).toBe('https://openrouter.ai/api/v1')
    expect(KINDS.gemini.address).toBe('https://generativelanguage.googleapis.com/v1beta/openai')
  })

  it('needs a key for a service reached with one, and none for a server of the person', () => {
    for (const kind of ['openai', 'anthropic', 'gemini', 'xai', 'openrouter'] as const) {
      expect(keyNeeded(kind, false)).toBe(true)
      expect(KINDS[kind].billing).toBe('per-request')
    }
    expect(KINDS.ollama.billing).toBe('none')
    expect(KINDS['openai-compatible'].billing).toBe('by-address')
    expect(keyNeeded('ollama', true)).toBe(false)
    expect(keyNeeded('openai-compatible', true)).toBe(false)
    expect(keyNeeded('openai-compatible', false)).toBe(true)
  })

  it('speaks the library the way the service documents it', () => {
    expect(KINDS.anthropic.api).toBe('anthropic-messages')
    expect(KINDS.openai.api).toBe('openai-responses')
    expect(KINDS.xai.api).toBe('openai-responses')
    for (const kind of ['gemini', 'openrouter', 'ollama', 'openai-compatible'] as const) expect(KINDS[kind].api).toBe('openai-completions')
  })
})
