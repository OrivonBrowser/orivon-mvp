// The `writtenAs` member of a name resolver: read back unchanged, and each form this build refuses with a reason a developer can act on.

import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'
import { SAMPLES } from './integration-samples.js'

const manifestWith = (integrations: unknown): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, integrations
})

function read (integrations: unknown): { integrations: readonly Integration[] | undefined, ignored: readonly string[] } {
  const result = parseManifest(manifestWith(integrations))
  if (!result.ok) throw new Error(result.reason)
  return { integrations: result.manifest.integrations, ignored: result.ignoredIntegrations }
}

function rejection (integrations: unknown): string {
  const result = parseManifest(manifestWith(integrations))
  if (result.ok) throw new Error('expected the manifest to be rejected, and it parsed instead')
  return result.reason
}

const FORM = { namespace: '.example', sign: '@', places: ['between', 'before'] }
const resolverWith = (writtenAs: unknown, namespaces: readonly string[] = ['.example']): Record<string, unknown> => ({ ...SAMPLES['name-resolution'], namespaces, writtenAs })
const form = (changes: Record<string, unknown>): Record<string, unknown> => resolverWith([{ ...FORM, ...changes }])

describe('manifest.integrations: the way a name resolver says its names are written', () => {
  it('reads the forms back unchanged', () => {
    const entry = resolverWith([FORM, { namespace: '.other', sign: '🦊', places: ['after'] }], ['.example', '.other'])
    expect(read([entry])).toEqual({ integrations: [entry], ignored: [] })
  })

  it.each([
    ['a list that is no list', resolverWith('@'), 'integrations[0].writtenAs must be an array'],
    ['an empty list', resolverWith([]), 'integrations[0].writtenAs must not be empty'],
    ['a form that is no object', resolverWith(['@']), 'integrations[0].writtenAs[0] must be an object'],
    ['a namespace that is not the resolver\'s', form({ namespace: '.other' }), 'must be one of the resolver\'s own namespaces'],
    ['every other name', resolverWith([{ ...FORM, namespace: '*' }], ['*']), 'never "*"'],
    ['a namespace DNS answers', resolverWith([{ ...FORM, namespace: '.com' }], ['.com']), 'the internet\'s DNS answers'],
    ['two forms of one namespace', resolverWith([FORM, { ...FORM, sign: '!' }]), 'lists .example twice'],
    ['a sign that is a letter', form({ sign: 'a' }), 'writtenAs[0].sign must be'],
    ['a sign that addresses use', form({ sign: ':' }), 'writtenAs[0].sign must be'],
    ['a sign of five characters', form({ sign: '!!!!!' }), 'writtenAs[0].sign must be'],
    ['a sign that folds to another', form({ sign: '＠' }), 'writtenAs[0].sign must be'],
    ['a missing sign', form({ sign: undefined }), 'writtenAs[0].sign must be'],
    ['no places', form({ places: [] }), 'writtenAs[0].places must list'],
    ['missing places', form({ places: undefined }), 'writtenAs[0].places is required'],
    ['one place twice', form({ places: ['before', 'before'] }), 'writtenAs[0].places must list'],
    ['before and after together', form({ places: ['before', 'after'] }), 'writtenAs[0].places must list'],
    ['a place that is not text', form({ places: [1] }), 'writtenAs[0].places[0] must be a string']
  ])('refuses %s', (_name, entry, reason) => {
    expect(rejection([entry])).toContain(reason)
  })

  it('skips the entry, without refusing the manifest, for a member or a place a later Orivon added', () => {
    for (const entry of [form({ extra: 1 }), form({ places: ['around'] })]) {
      const result = read([entry])
      expect(result.integrations).toBeUndefined()
      expect(result.ignored).toHaveLength(1)
    }
  })
})
