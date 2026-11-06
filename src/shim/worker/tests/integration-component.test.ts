import { describe, expect, it } from 'vitest'
import { hasJspi } from '../../wasi/tests/support/jspi.js'
import { runIntegrationComponent } from '../integration-component.js'
import type { IntegrationParent } from '../integration-component.js'
import type { ComponentOutcome, FromComponent, ToComponent } from '../integration-component-protocol.js'
import type { WitValue } from '../integration-value.js'
import { BASE, CODE, GLUE, START, bytes, componentDeps, integer, integers, text } from './support/component-logic.js'

/** A Worker's far end: the messages it posted, and a way to send it one. */
function rig (): { parent: IntegrationParent, posted: FromComponent[], send: (message: ToComponent) => void, next: (type: FromComponent['type']) => Promise<FromComponent> } {
  const posted: FromComponent[] = []
  const handlers: Array<(message: ToComponent) => void> = []
  const waiting: Array<{ type: string, resolve: (message: FromComponent) => void }> = []
  return {
    posted,
    parent: {
      post: (message) => {
        posted.push(message)
        const index = waiting.findIndex((candidate) => candidate.type === message.type)
        if (index >= 0) waiting.splice(index, 1)[0]!.resolve(message)
      },
      onMessage: (handler) => { handlers.push(handler) }
    },
    send: (message) => { handlers.forEach((handler) => { handler(message) }) },
    next: async (type) => {
      const found = posted.find((message) => message.type === type)
      return found ?? await new Promise((resolve) => { waiting.push({ type, resolve }) })
    }
  }
}

let nextId = 0
async function call (far: ReturnType<typeof rig>, fn: string, args: WitValue[], code = CODE): Promise<ComponentOutcome> {
  nextId += 1
  const id = nextId
  far.send({ type: 'component-call', id, code, function: fn, args, context: { id: 100 + id, depth: 0, remainingMs: 5000 } })
  for (;;) {
    const found = far.posted.find((message) => message.type === 'component-result' && message.id === id)
    if (found?.type === 'component-result') return found.outcome
    await new Promise<void>((resolve) => { setTimeout(resolve, 5) })
  }
}

async function started (): Promise<ReturnType<typeof rig>> {
  const far = rig()
  void runIntegrationComponent(START, far.parent, componentDeps())
  const ready = await far.next('component-ready')
  expect(ready).toEqual({ type: 'component-ready', background: false })
  return far
}

/** The imports the Worker hands the glue's `instantiate`, taken before the component is instantiated. */
async function importsOf (far: ReturnType<typeof rig>): Promise<Record<string, Record<string, (...args: unknown[]) => unknown>>> {
  let taken: Record<string, Record<string, (...args: unknown[]) => unknown>> | undefined
  const deps = { ...componentDeps(), loadGlue: async () => async (_modules: unknown, imports: Record<string, unknown>) => { taken = imports as typeof taken; throw new Error('taken') } }
  void runIntegrationComponent(START, far.parent, deps as never)
  await far.next('component-failed')
  return taken as NonNullable<typeof taken>
}

describe('the progress import of the component\'s world', () => {
  it('is handed to the component, so a component built against the world instantiates', async () => {
    const far = rig()
    const imports = await importsOf(far)
    expect(typeof imports['orivon:integration/progress']?.['report']).toBe('function')
  })

  it('posts the line with the id of the call the component names, and the fraction when it gave one', async () => {
    const far = rig()
    const report = (await importsOf(far))['orivon:integration/progress']!['report']!
    report(105n, '3 of 5 chunks', 0.6)
    report(105n, 'no fraction', undefined)
    expect(far.posted.filter((message) => message.type === 'component-progress')).toEqual([
      { type: 'component-progress', serving: 105, detail: '3 of 5 chunks', fraction: 0.6 },
      { type: 'component-progress', serving: 105, detail: 'no fraction' }
    ])
  })

  it('cuts a huge line before it crosses, and never throws, whatever the component hands over or whatever the far end does', async () => {
    const far = rig()
    const report = (await importsOf(far))['orivon:integration/progress']!['report']!
    report(1n, 'x'.repeat(100_000), 0.5)
    expect((far.posted.find((message) => message.type === 'component-progress') as { detail: string }).detail).toHaveLength(1024)
    for (const args of [[], [undefined, undefined, undefined], ['x', 5, {}], [1n, 7, 'y'], [Symbol('x'), Symbol('y'), 3n]]) expect(() => report(...args), JSON.stringify(args, (_key, value) => typeof value === 'bigint' ? Number(value) : typeof value === 'symbol' ? 'symbol' : value)).not.toThrow()
    const broken = rig()
    const reportBroken = (await importsOf({ ...broken, parent: { ...broken.parent, post: (message) => { if (message.type === 'component-progress') throw new Error('the port is gone'); broken.parent.post(message) } } }))['orivon:integration/progress']!['report']!
    expect(() => reportBroken(1n, 'a line')).not.toThrow()
  })
})

describe.skipIf(!hasJspi)('the committed logic component, in the Worker', () => {
  it('instantiates and answers one call of its code', async () => {
    const far = await started()
    expect(await call(far, 'add', [integer(2), integer(40)])).toEqual({ ok: true, value: integer(42) })
  })

  it('answers each function from the node table it is handed', async () => {
    const far = await started()
    expect(await call(far, 'multiply', [integer(6), integer(7)])).toEqual({ ok: true, value: integer(42) })
    expect(await call(far, 'divide', [integer(1), integer(4)])).toEqual({ ok: true, value: { nodes: [{ tag: 'number', val: 0.25 }], root: 0 } })
    expect(await call(far, 'sum', [integers(1, 2, 3, 4)])).toEqual({ ok: true, value: integer(10) })
    expect(await call(far, 'reverse', [bytes([1, 2, 3])])).toMatchObject({ ok: true, value: { nodes: [{ tag: 'bytes' }], root: 0 } })
    const described = await call(far, 'describe', [text('héllo')])
    expect(described).toMatchObject({ ok: true, value: { root: 0, nodes: [{ tag: 'object-of' }, { tag: 'text', val: 'héllo' }, { tag: 'integer', val: 5n }] } })
  })

  it('reports the kind of failure the component returned, whatever the function', async () => {
    const far = await started()
    expect(await call(far, 'divide', [integer(1), integer(0)])).toEqual({ ok: false, failure: 'invalid' })
    expect(await call(far, 'multiply', [integer(2n ** 62n), integer(4)])).toEqual({ ok: false, failure: 'limit' })
    expect(await call(far, 'add', [text('x'), integer(1)])).toEqual({ ok: false, failure: 'invalid' })
    expect(await call(far, 'nothing', [])).toEqual({ ok: false, failure: 'invalid' })
    expect(await call(far, 'add', [integer(1), integer(1)], 'OTHER_0_1@component-logic.eth')).toEqual({ ok: false, failure: 'invalid' })
  })

  it('suspends in a call of its own to the browser and comes back with the answer, naming the call it serves', async () => {
    const far = await started()
    const pending = call(far, 'relay', [text('ECHO_0_1@x.eth'), text('echo'), text('hi')])
    const asked = await far.next('component-uses')
    expect(asked).toMatchObject({ type: 'component-uses', code: 'ECHO_0_1@x.eth', function: 'echo', args: [text('hi')] })
    expect((asked as { serving: number }).serving).toBe(100 + nextId)
    far.send({ type: 'component-uses-reply', id: (asked as { id: number }).id, outcome: { ok: true, value: text('back') } })
    expect(await pending).toEqual({ ok: true, value: text('back') })
  })

  it('answers the relay under the code of a type that holds no keys, and no other function under it', async () => {
    const far = await started()
    const relay = 'RELAY_0_1@component-logic.eth'
    const pending = call(far, 'relay', [text('ECHO_0_1@component-logic.eth'), text('echo'), text('hi')], relay)
    const asked = await far.next('component-uses')
    expect(asked).toMatchObject({ type: 'component-uses', code: 'ECHO_0_1@component-logic.eth', function: 'echo', args: [text('hi')] })
    far.send({ type: 'component-uses-reply', id: (asked as { id: number }).id, outcome: { ok: true, value: text('echo:hi') } })
    expect(await pending).toEqual({ ok: true, value: text('echo:hi') })
    expect(await call(far, 'add', [integer(1), integer(1)], relay)).toEqual({ ok: false, failure: 'invalid' })
  })

  it('reads a refusal from the browser as the failure it names', async () => {
    const far = await started()
    const pending = call(far, 'relay', [text('ECHO_0_1@x.eth'), text('echo'), text('hi')])
    const asked = await far.next('component-uses')
    far.send({ type: 'component-uses-reply', id: (asked as { id: number }).id, outcome: { ok: false, failure: 'denied' } })
    expect(await pending).toEqual({ ok: false, failure: 'denied' })
  })

  it('refuses a second call while one is suspended, since a second entry would corrupt the memory the first left mid-call', async () => {
    const far = await started()
    const pending = call(far, 'relay', [text('ECHO_0_1@x.eth'), text('echo'), text('hi')])
    const asked = await far.next('component-uses')
    expect(await call(far, 'add', [integer(1), integer(1)])).toEqual({ ok: false, failure: 'limit' })
    far.send({ type: 'component-uses-reply', id: (asked as { id: number }).id, outcome: { ok: true, value: text('done') } })
    expect(await pending).toEqual({ ok: true, value: text('done') })
    expect(await call(far, 'add', [integer(1), integer(1)])).toEqual({ ok: true, value: integer(2) })
  })

  it('does not run glue that names sockets, and says so', async () => {
    const far = rig()
    const poisoned = (glue: string): string => `${glue}\nconst stolen = imports['wasi:sockets/tcp']`
    void runIntegrationComponent(START, far.parent, componentDeps(poisoned))
    const failed = await far.next('component-failed')
    expect(failed).toMatchObject({ type: 'component-failed', reason: expect.stringContaining('wasi:sockets/tcp') as unknown as string })
    expect(far.posted.some((message) => message.type === 'component-ready')).toBe(false)
  })

  it('does not run glue that lowers an import the host answers asynchronously as a synchronous one', async () => {
    const far = rig()
    void runIntegrationComponent(START, far.parent, componentDeps((glue) => glue.replace(/([\w$]+)\.manuallyAsync\s*=\s*!0/g, 'void 0')))
    const failed = await far.next('component-failed')
    expect(failed).toMatchObject({ type: 'component-failed' })
  })

  it('answers unavailable to a call made to the background instance, which serves none', async () => {
    const far = rig()
    void runIntegrationComponent({ ...START, role: 'background' }, far.parent, componentDeps())
    await far.next('component-ready')
    expect(await call(far, 'add', [integer(1), integer(1)])).toEqual({ ok: false, failure: 'unavailable' })
  })

  it('addresses its files by the folder it was started with', () => {
    expect(new URL('component-logic.core.wasm', BASE).href).toBe(`${BASE}component-logic.core.wasm`)
    expect(GLUE.startsWith(BASE)).toBe(true)
  })
})

describe('a component that exports the background interface, with a fake instantiate', () => {
  const provider = async (): Promise<WitValue> => integer(1)
  const exportsOf = (run: () => Promise<unknown>): Record<string, unknown> => ({
    'orivon:integration/provider': { call: provider },
    'orivon:integration/background': { run }
  })
  const depsWith = (exports: Record<string, unknown>): ReturnType<typeof componentDeps> => ({
    ...componentDeps(),
    fetchText: async () => '',
    loadGlue: async () => async () => exports
  })

  it('serves calls and reports the background export when run is not transpiled as asynchronous, since a provider never calls it', async () => {
    const far = rig()
    void runIntegrationComponent(START, far.parent, depsWith(exportsOf((() => undefined) as unknown as () => Promise<unknown>)))
    expect(await far.next('component-ready')).toEqual({ type: 'component-ready', background: true })
    expect(await call(far, 'add', [integer(1), integer(1)])).toEqual({ ok: true, value: integer(1) })
  })

  it('fails only the background role when run is not asynchronous', async () => {
    const far = rig()
    void runIntegrationComponent({ ...START, role: 'background' }, far.parent, depsWith(exportsOf((() => undefined) as unknown as () => Promise<unknown>)))
    expect(await far.next('component-failed')).toMatchObject({ type: 'component-failed', reason: expect.stringContaining('asynchronous') as unknown as string })
  })

  it('reports the end of a run that resolves', async () => {
    const far = rig()
    void runIntegrationComponent({ ...START, role: 'background' }, far.parent, depsWith(exportsOf(async () => undefined)))
    expect(await far.next('component-background-ended')).toEqual({ type: 'component-background-ended', failure: undefined })
  })

  it('reports the failure a run ends in', async () => {
    const far = rig()
    const run = async (): Promise<never> => { throw Object.assign(new Error('limit'), { payload: 'limit' }) }
    void runIntegrationComponent({ ...START, role: 'background' }, far.parent, depsWith(exportsOf(run)))
    expect(await far.next('component-background-ended')).toEqual({ type: 'component-background-ended', failure: 'limit' })
  })
})

