// The browser's own id for a model a service names in its own words: a vendor's prefix, a dot where the catalogue has a dash, a dated copy and the
// alias a program takes all name the model the catalogue calls by one id, and a model the catalogue does not know has none.
import { describe, expect, it } from 'vitest'
import type { Catalogue, CatalogueEntry } from '../../model-providers/model-lists.js'
import { createPiRunner } from '../../model-providers/pi-bridge.js'
import { buildIndex, canonicalIdOf, familyLatest } from '../canonical-models.js'

const entry = (name: string): CatalogueEntry => ({ name, contextTokens: 200_000, outputTokens: 64_000, tools: true, images: true })

const CATALOGUE: Catalogue = new Map([
  ['gpt-5', entry('GPT-5')],
  ['gpt-5.4', entry('GPT-5.4')],
  ['gpt-4o', entry('GPT-4o')],
  ['gpt-4o-2024-08-06', entry('GPT-4o (2024-08-06)')],
  ['gemini-2.5-pro', entry('Gemini 2.5 Pro')],
  ['grok-4.3', entry('Grok 4.3')],
  ['claude-sonnet-4-5', entry('Claude Sonnet 4.5 (latest)')],
  ['claude-sonnet-4-5-20250929', entry('Claude Sonnet 4.5')],
  ['claude-sonnet-5', entry('Claude Sonnet 5')],
  ['claude-sonnet-5-5', entry('Claude Sonnet 5.5')],
  ['claude-opus-5', entry('Claude Opus 5')],
  ['claude-opus-5-5', entry('Claude Opus 5.5')],
  ['claude-haiku-4-5', entry('Claude Haiku 4.5 (latest)')],
  ['claude-haiku-4-5-20251001', entry('Claude Haiku 4.5')]
])
const index = buildIndex(CATALOGUE)

describe('the catalogue id of a name a service gives', () => {
  it('keeps an id the catalogue holds', () => {
    expect(canonicalIdOf(index, 'gpt-5')).toBe('gpt-5')
    expect(canonicalIdOf(index, 'gemini-2.5-pro')).toBe('gemini-2.5-pro')
  })

  it('takes the vendor prefix of an aggregator off', () => {
    expect(canonicalIdOf(index, 'openai/gpt-5')).toBe('gpt-5')
    expect(canonicalIdOf(index, 'google/gemini-2.5-pro')).toBe('gemini-2.5-pro')
    expect(canonicalIdOf(index, 'x-ai/grok-4.3')).toBe('grok-4.3')
  })

  it('reads a dot as the dash the catalogue writes, and the other way round', () => {
    expect(canonicalIdOf(index, 'anthropic/claude-sonnet-4.5')).toBe('claude-sonnet-4-5')
    expect(canonicalIdOf(index, 'gpt-5-4')).toBe('gpt-5.4')
  })

  it('reads a dated copy as the undated model when the catalogue holds both', () => {
    expect(canonicalIdOf(index, 'claude-sonnet-4-5-20250929')).toBe('claude-sonnet-4-5')
    expect(canonicalIdOf(index, 'gpt-4o-2024-08-06')).toBe('gpt-4o')
    expect(canonicalIdOf(index, 'openai/gpt-4o-2024-11-20')).toBe('gpt-4o')
  })

  it('reads in lower case', () => {
    expect(canonicalIdOf(index, 'OpenAI/GPT-5')).toBe('gpt-5')
  })

  it('has no id for a model the catalogue does not know', () => {
    expect(canonicalIdOf(index, 'llama3.2:latest')).toBeUndefined()
    expect(canonicalIdOf(index, 'meta-llama/llama-3.3-70b')).toBeUndefined()
    expect(canonicalIdOf(index, 'fixture-small')).toBeUndefined()
    expect(canonicalIdOf(index, 'sonnet'), 'an alias is a program\'s word, read only for the program').toBeUndefined()
  })

  it('refuses to guess between two catalogue ids that read alike', () => {
    const twins = buildIndex(new Map([['model-1.5', entry('One point five')], ['model-1-5', entry('One dash five')]]))
    expect(canonicalIdOf(twins, 'model-1.5')).toBe('model-1.5')
    expect(canonicalIdOf(twins, 'model-1-5')).toBe('model-1-5')
    expect(canonicalIdOf(twins, 'vendor/model-1.5')).toBe('model-1.5')
    expect(canonicalIdOf(twins, 'model.1-5'), 'a name that is neither could be either').toBeUndefined()
  })
})

describe('the newest model of a family', () => {
  it('is the highest version of the family the catalogue holds undated', () => {
    expect(familyLatest(index, 'sonnet')).toBe('claude-sonnet-5-5')
    expect(familyLatest(index, 'opus')).toBe('claude-opus-5-5')
    expect(familyLatest(index, 'haiku')).toBe('claude-haiku-4-5')
  })

  it('has none for a family the catalogue lacks, or a word that is no family', () => {
    expect(familyLatest(buildIndex(new Map()), 'sonnet')).toBeUndefined()
    expect(familyLatest(index, 'llama')).toBeUndefined()
  })

  it('reads a major version with no minor as the minor zero', () => {
    expect(familyLatest(buildIndex(new Map([['claude-sonnet-5', entry('S5')], ['claude-sonnet-4-6', entry('S46')]])), 'sonnet')).toBe('claude-sonnet-5')
  })
})

describe('the library\'s own catalogue', () => {
  it('maps every id it holds to an id it holds, and the aliases to the newest of their family', async () => {
    const runner = createPiRunner()
    const merged = new Map<string, CatalogueEntry>()
    for (const kind of ['openai', 'anthropic', 'gemini', 'xai'] as const) for (const [id, held] of await runner.catalogue(kind)) merged.set(id, held)
    expect(merged.size).toBeGreaterThan(50)
    const real = buildIndex(merged)
    for (const id of merged.keys()) expect(merged.has(canonicalIdOf(real, id) ?? ''), `${id} maps to an id the catalogue holds`).toBe(true)
    for (const family of ['sonnet', 'opus', 'haiku']) expect(merged.has(familyLatest(real, family) ?? ''), `${family} has a newest model`).toBe(true)
  })
})
