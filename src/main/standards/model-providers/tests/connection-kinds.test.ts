import { describe, expect, it } from 'vitest'
import { addressFor, billingFor, connectionOf } from '../connection.js'
import { CONNECTION_KINDS, KINDS, keyNeeded } from '../connection-kinds.js'
import type { ConnectionKind } from '../connection-kinds.js'

const model = { id: 'm', name: 'M', contextTokens: 8192, outputTokens: 1024, tools: true, images: false }
const stored = (kind: ConnectionKind, baseUrl: string, billing: string): unknown => ({ id: 'model-0123456789ab', kind, name: 'Mine', baseUrl, billing, models: [model], addedAt: 1 })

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

  it('pays per request for a service reached with a key, and nothing for a server of the person', () => {
    for (const kind of ['openai', 'anthropic', 'gemini', 'xai', 'openrouter'] as const) {
      expect(billingFor(kind, false)).toBe('per-request')
      expect(keyNeeded(kind, false)).toBe(true)
    }
    expect(billingFor('ollama', true)).toBe('none')
    expect(billingFor('ollama', false)).toBe('none')
    expect(keyNeeded('ollama', true)).toBe(false)
    expect(billingFor('openai-compatible', true)).toBe('none')
    expect(billingFor('openai-compatible', false)).toBe('per-request')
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

describe('the address of a kind', () => {
  it('is the fixed one for a hosted service, and refuses another', () => {
    expect(addressFor('openai', undefined)).toEqual({ ok: true, url: 'https://api.openai.com/v1', local: false })
    expect(addressFor('openai', 'https://api.openai.com/v1/')).toEqual({ ok: true, url: 'https://api.openai.com/v1', local: false })
    expect(addressFor('openai', 'https://api.example.test/v1')).toMatchObject({ ok: false })
    expect(addressFor('anthropic', 'http://127.0.0.1:9/v1')).toMatchObject({ ok: false })
  })

  it('is the one the person gives for a server, with the API path Ollama needs added', () => {
    expect(addressFor('ollama', undefined)).toEqual({ ok: true, url: 'http://127.0.0.1:11434/v1', local: true })
    expect(addressFor('ollama', 'http://192.168.1.20:11434')).toEqual({ ok: true, url: 'http://192.168.1.20:11434/v1', local: true })
    expect(addressFor('ollama', 'http://localhost:11434/v1/')).toEqual({ ok: true, url: 'http://localhost:11434/v1', local: true })
    expect(addressFor('ollama', 'http://example.test:11434')).toMatchObject({ ok: false })
    expect(addressFor('openai-compatible', undefined)).toMatchObject({ ok: false })
    expect(addressFor('openai-compatible', 'http://127.0.0.1:1234/v1')).toEqual({ ok: true, url: 'http://127.0.0.1:1234/v1', local: true })
  })
})

describe('a description read back from the profile', () => {
  it('is kept when its address and its billing are the kind\'s', () => {
    expect(connectionOf(stored('openai', 'https://api.openai.com/v1', 'per-request'))).toMatchObject({ kind: 'openai', refreshedAt: 1 })
    expect(connectionOf(stored('ollama', 'http://127.0.0.1:11434/v1', 'none'))).toMatchObject({ kind: 'ollama' })
  })

  it('is dropped when a hosted kind names another address, or a kind is billed the way it is not', () => {
    expect(connectionOf(stored('openai', 'https://api.example.test/v1', 'per-request'))).toBeUndefined()
    expect(connectionOf(stored('openai', 'https://api.openai.com/v1', 'none'))).toBeUndefined()
    expect(connectionOf(stored('openai', 'https://api.openai.com/v1', 'subscription'))).toBeUndefined()
    expect(connectionOf(stored('openai-compatible', 'http://127.0.0.1:1234/v1', 'per-request'))).toBeUndefined()
    expect(connectionOf(stored('anthropic' as ConnectionKind, 'https://api.anthropic.com', 'per-request'))).toBeDefined()
    expect(connectionOf(stored('nothing' as ConnectionKind, 'https://api.openai.com/v1', 'per-request'))).toBeUndefined()
  })
})
