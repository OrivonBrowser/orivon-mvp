// A call the verifier host makes for a read main made for no tab (`background`) is made as work no tab caused, so the report's lookup counts leave it out; the same call with no mark is a lookup of a page's load.

import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'
import type { NameLookupEnding } from '../../diagnostics/name-lookup-hook.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { createCodeCallAnswerer } from '../code-call-answerer.js'
import type { CodeCall } from '../code-call-answerer.js'

const PROVIDER = 'integration:https://fixture.example#names'
const provenance = { by: 'Fixture names', proven: false }

/** An installed name resolver for `.fixturens`: it answers, or fails, as `answers` says. */
function resolver (answers: boolean): CodeProvider {
  return {
    id: PROVIDER, name: 'fixture', where: 'this computer', codes: ['NAMES_0_1'], keys: ['.fixturens'],
    call: async () => {
      if (!answers) throw fail('unavailable', 'down')
      return { ownerDefault: null, records: [], provenance }
    }
  }
}

/** The call the host posts for the load of a name of the resolver, with `change` on it. */
const call = (change: Partial<CodeCall> = {}): CodeCall => ({ id: 1, code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], deadlineMs: 5_000, onBehalfOf: 'load of site.fixturens', provider: 'r1', ...change })

/** What the report's lookup count is told, and what the host is answered, for one call over a real router. */
async function answered (providers: readonly CodeProvider[], change: Partial<CodeCall>): Promise<{ endings: NameLookupEnding[], reply: Extract<ToHost, { type: 'code-reply' }> }> {
  const endings: NameLookupEnding[] = []
  const router = createStandardRouter({
    registry: createStandardRegistry(OFFICIAL_MODULES).asView(),
    providers: { providersFor: () => providers, coreFor: () => [] },
    now: Date.now,
    noteLookup: () => (ending) => { endings.push(ending) }
  })
  const reply = await new Promise<Extract<ToHost, { type: 'code-reply' }>>((resolve) => {
    const answerer = createCodeCallAnswerer({
      router: () => router,
      resolverOf: (handle) => handle === 'r1' ? { provider: PROVIDER, namespace: '.fixturens', code: 'NAMES_0_1' } : undefined,
      handleOf: () => 'n0',
      hasGroup: (namespace) => namespace === '.fixturens',
      reply: resolve
    })
    answerer.answer(call(change))
  })
  return { endings, reply }
}

describe('the lookups of a call the verifier host made', () => {
  it('counts a failed lookup of a call that says nothing of a background, as it always did', async () => {
    const { endings, reply } = await answered([resolver(false)], {})
    expect(reply).toMatchObject({ ok: false, code: 'unavailable' })
    expect(endings).toEqual(['failed'])
  })

  it('counts a failed lookup of a call that says it is not for a read no tab started', async () => {
    const { endings } = await answered([resolver(false)], { background: false })
    expect(endings).toEqual(['failed'])
  })

  it('counts no lookup, answered or failed, of a call that says it is for a read no tab started, and answers it as any other', async () => {
    const failing = await answered([resolver(false)], { background: true })
    expect(failing.reply).toMatchObject({ ok: false, code: 'unavailable' })
    expect(failing.endings).toEqual([])
    const answering = await answered([resolver(true)], { background: true })
    expect(answering.reply).toMatchObject({ ok: true })
    expect(answering.endings).toEqual([])
    expect((await answered([resolver(true)], {})).endings).toEqual(['answered'])
  })

  it('hands the router the background only when the call has it, and never as a property of a page\'s lane', async () => {
    const callInternal = vi.fn(async () => ({ ownerDefault: null, records: [] }))
    const answerer = createCodeCallAnswerer({
      router: () => ({ callInternal }) as never,
      resolverOf: () => ({ provider: PROVIDER, namespace: '.fixturens', code: 'NAMES_0_1' }),
      handleOf: () => 'n0',
      hasGroup: () => true,
      reply: () => {}
    })
    answerer.answer(call({ id: 1, background: true }))
    answerer.answer(call({ id: 2 }))
    answerer.answer(call({ id: 3, background: false, lane: 'page' }))
    await vi.waitFor(() => { expect(callInternal).toHaveBeenCalledTimes(3) })
    const options = callInternal.mock.calls.map((made) => (made as unknown as unknown[])[4] as Record<string, unknown>)
    expect(options[0]).toMatchObject({ background: true })
    expect(options[0]).not.toHaveProperty('lane')
    expect(options[1]).not.toHaveProperty('background')
    expect(options[2]).not.toHaveProperty('background')
    expect(options[2]).toMatchObject({ lane: 'page' })
  })
})
