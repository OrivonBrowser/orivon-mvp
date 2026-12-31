// The forms of names main puts in force: of the resolver rows the router takes that are on and whose namespace is on the integration path, in the registry's order.

import { describe, expect, it } from 'vitest'
import type { NameForm } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { NameForms } from '../../../protocols/name-forms.js'
import { NameRouter } from '../../../protocols/name-router.js'
import { followNameForms, followNameRouter, nameFormsOf } from '../name-router-feed.js'
import type { NameRouterSource } from '../name-router-feed.js'

const AT: NameForm = { namespace: '.ox', sign: '@', places: ['between'] }

function row (id: string, key: string, changes: Partial<IntegrationEntry> & { writtenAs?: readonly NameForm[] } = {}): IntegrationEntry {
  const { writtenAs = [{ ...AT, namespace: key }], ...rest } = changes
  const origin = `https://${id}.host.example`
  return {
    id: `${origin}#${id}`,
    principal: `integration:${origin}#${id}` as Principal,
    type: 'name-resolution',
    key,
    origin,
    builtIn: false,
    name: `Resolver ${id}`,
    scope: 'browser',
    state: 'on',
    order: 0,
    declarationHash: 'a'.repeat(64),
    declaration: { type: 'name-resolution', id, name: `Resolver ${id}`, namespaces: [key], writtenAs },
    ...rest
  } as IntegrationEntry
}

function source (entries: readonly IntegrationEntry[], extra: { revoked?: string, stopped?: Principal } = {}): NameRouterSource & { set: (next: readonly IntegrationEntry[]) => void } {
  let held = entries
  const heard = new Set<() => void>()
  return {
    entries: () => held,
    revocationOf: (entry) => entry.id === extra.revoked ? 'bad' : undefined,
    grants: { stopped: () => new Set(extra.stopped === undefined ? [] : [extra.stopped]) },
    onChange: (listener) => { heard.add(listener); return () => { heard.delete(listener) } },
    set: (next) => { held = next; for (const listener of [...heard]) listener() }
  }
}

function fed (from: NameRouterSource): { router: NameRouter, forms: NameForms, stop: () => void } {
  const router = new NameRouter()
  const forms = new NameForms()
  const stopRouter = followNameRouter(from, router, () => {})
  const stopForms = followNameForms(from, router, forms)
  return { router, forms, stop: () => { stopRouter(); stopForms() } }
}

const names = (forms: NameForms): string[] => forms.all().map(({ by }) => by)

describe('the forms of names main puts in force', () => {
  it('holds each resolver\'s form for its own namespace, with the row and who brought it, in the registry\'s order', () => {
    const { forms } = fed(source([row('one', '.ox'), row('two', '.other')]))
    expect(forms.all()).toEqual([
      { ...AT, row: 'https://one.host.example#one', by: 'Resolver one' },
      { ...AT, namespace: '.other', row: 'https://two.host.example#two', by: 'Resolver two' }
    ])
    expect(forms.holds('alice--place.ox')).toBe(true)
  })

  it('takes the form of the person\'s first row where two write one namespace', () => {
    const { forms } = fed(source([row('two', '.ox', { order: 1, writtenAs: [{ ...AT, sign: '!' }] }), row('one', '.ox', { order: 0 })]))
    expect(forms.writtenOf('alice--place.ox')?.name).toBe('alice@place')
  })

  it.each([
    ['a row switched off', [row('one', '.ox', { state: 'off' })], {}],
    ['a revoked row', [row('one', '.ox')], { revoked: 'https://one.host.example#one' }],
    ['a stopped row', [row('one', '.ox')], { stopped: 'integration:https://one.host.example#one' as Principal }],
    ['a row with no form', [row('one', '.ox', { writtenAs: [] })], {}],
    ['a row the router leaves out', [row('one', '.localhost')], {}]
  ])('leaves out %s', (_name, entries, extra) => {
    expect(nameFormsOf(source(entries, extra), fed(source(entries, extra)).router)).toEqual([])
  })

  it('leaves out a namespace the router does not put on the integration path', () => {
    expect(nameFormsOf(source([row('one', '.ox')]), { pathOf: () => 'engine' })).toEqual([])
  })

  it('follows the registry, and stops when told to', () => {
    const from = source([row('one', '.ox')])
    const { forms, stop } = fed(from)
    from.set([row('one', '.ox', { state: 'off' })])
    expect(names(forms)).toEqual([])
    from.set([row('one', '.ox')])
    expect(names(forms)).toEqual(['Resolver one'])
    stop()
    from.set([])
    expect(names(forms)).toEqual(['Resolver one'])
  })
})
