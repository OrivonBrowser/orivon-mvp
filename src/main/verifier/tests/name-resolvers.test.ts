// The list of installed name resolvers the verifier host is told of: the integrations' rows of `NAMES_0_1` in the person's order, one for each namespace
// a row serves, under a handle that is not the provider's id, with the name of the row cleaned. The host hears of a change only when the list is different.

import { describe, expect, it, vi } from 'vitest'
import { MAX_NAME_RESOLVERS } from '../../../protocols/verifier-host/protocol.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'
import { createNameResolverService, createNameResolvers } from '../name-resolvers.js'

const integration = (n: number): string => `integration:https://resolver${n}.example#names`
const provider = (id: string, name: string, keys: readonly string[] | undefined): { id: string, name: string, keys?: readonly string[] } => ({ id, name, ...(keys === undefined ? {} : { keys }) })

function service (rows: () => ReadonlyArray<ReturnType<typeof provider>>, reaches: (id: string) => boolean = () => false): { readonly sent: Array<readonly unknown[]>, readonly resolvers: ReturnType<typeof createNameResolvers> } {
  const sent: Array<readonly unknown[]> = []
  const resolvers = createNameResolvers({ providers: () => ({ providersFor: () => rows() as never }), reaches, send: (list) => sent.push(list), log: () => undefined })
  return { sent, resolvers }
}

describe('the installed name resolvers handed to the verifier host', () => {
  it('lists an integration\'s row once for each namespace it serves, in the order of the table', () => {
    const { resolvers } = service(() => [provider(integration(1), 'Fixture names', ['.fixturens', '.eth']), provider(integration(2), 'Second', ['.fixturens'])])
    const list = resolvers.entries()
    expect(list.map((entry) => [entry.namespace, entry.name])).toEqual([['.fixturens', 'Fixture names'], ['.eth', 'Fixture names'], ['.fixturens', 'Second']])
    expect(new Set(list.map((entry) => entry.handle)).size).toBe(3)
  })

  it('never hands out the id of a provider, and a handle names its provider and namespace only for the list last handed out', () => {
    const id = integration(1)
    const { resolvers } = service(() => [provider(id, 'Fixture names', ['.fixturens'])])
    const [entry] = resolvers.entries()
    expect(JSON.stringify(entry)).not.toContain(id)
    expect(entry?.handle).toMatch(/^[a-z0-9]{1,32}$/)
    expect(resolvers.routeOf(entry?.handle ?? '')).toEqual({ provider: id, namespace: '.fixturens' })
    expect(resolvers.routeOf('r000000000000')).toBeUndefined()
  })

  it('gives the names of the list last handed out, and only those', () => {
    let rows = [provider(integration(1), 'Fixture names', ['.fixturens'])]
    const { resolvers } = service(() => rows)
    expect([...resolvers.names()]).toEqual([])
    resolvers.entries()
    expect([...resolvers.names()]).toEqual(['Fixture names'])
    rows = [provider(integration(2), 'Second', ['.fixturens'])]
    resolvers.changed()
    expect([...resolvers.names()]).toEqual(['Second'])
  })

  it('keeps the browser\'s own providers and a provider with no namespace out of the list', () => {
    const { resolvers } = service(() => [provider('internal:verifier', 'The verifier', ['.eth']), provider('internal:fixture', 'Fixture', ['.fixturens']), provider(integration(3), 'No keys', undefined)])
    expect(resolvers.entries()).toEqual([])
  })

  it('names a row as the person sees it, never as one of Orivon\'s own sources', () => {
    const { resolvers } = service(() => [provider(integration(1), 'Helios', ['.fixturens']), provider(integration(2), 'Bad‮Name', ['.fixturens'])])
    expect(resolvers.entries().map((entry) => entry.name)).toEqual(['Helios (installed resolver)', 'BadName'])
  })

  it('says whether the row uses other codes, from the registry', () => {
    const { resolvers } = service(() => [provider(integration(1), 'A', ['.a']), provider(integration(2), 'B', ['.b'])], (id) => id === integration(2))
    expect(resolvers.entries().map((entry) => entry.reaches)).toEqual([false, true])
  })

  it('stops at the most the host takes, saying so', () => {
    const log = vi.fn()
    const rows = Array.from({ length: MAX_NAME_RESOLVERS + 5 }, (_, n) => provider(integration(n + 1), `Resolver ${n}`, ['.fixturens']))
    const resolvers = createNameResolvers({ providers: () => ({ providersFor: () => rows as never }), reaches: () => false, send: () => undefined, log })
    expect(resolvers.entries()).toHaveLength(MAX_NAME_RESOLVERS)
    expect(log).toHaveBeenCalledOnce()
  })

  it('tells the host of a change once, and says nothing for a change that is not one', () => {
    let rows = [provider(integration(1), 'Fixture names', ['.fixturens'])]
    const { resolvers, sent } = service(() => rows)
    resolvers.entries()
    resolvers.changed()
    expect(sent).toHaveLength(0)
    rows = [...rows, provider(integration(2), 'Second', ['.fixturens'])]
    resolvers.changed()
    resolvers.changed()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toHaveLength(2)
    rows = []
    resolvers.changed()
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual([])
  })

  it('maps the handles of a list the host was last told, and none of one it was not', () => {
    let rows = [provider(integration(1), 'Fixture names', ['.fixturens'])]
    const { resolvers } = service(() => rows)
    const first = resolvers.entries()[0]?.handle ?? ''
    rows = []
    resolvers.changed()
    expect(resolvers.routeOf(first)).toBeUndefined()
  })
})

describe('the service of the installed name resolvers', () => {
  it('sends the host a list under the type it reads, and has no answer while the standards do not exist', () => {
    const sent: ToHost[] = []
    let standards: unknown
    const made = createNameResolverService({ standardsOf: () => standards as never, reaches: () => false, send: (message) => sent.push(message) })
    made.resolvers.changed()
    expect(sent).toEqual([])
    standards = { providers: { providersFor: () => [provider(integration(1), 'Fixture names', ['.fixturens'])] } }
    made.resolvers.changed()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ type: 'name-resolvers', resolvers: [{ namespace: '.fixturens', name: 'Fixture names', reaches: false }] })
    made.calls.answer({ id: 1, name: 'site.fixturens', deadlineMs: 1000, onBehalfOf: 'load of site.fixturens', provider: 'r00' })
    expect(sent[1]).toEqual({ type: 'names-reply', id: 1, ok: false, code: 'invalid' })
  })
})
