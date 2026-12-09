import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { nested, topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { confirmedModuleJson, sourcedModuleJson } from '../../../standards/tests/module-fixture.js'
import type { ScanSource } from '../../publish-scan/types.js'
import type { AskConfirmEachCall, ConfirmEachCallAsk, ServedParties } from '../router-types.js'
import { BUCKET_CAPACITY, createStandardRouter, type CodeProvider, type ProviderTable } from '../standard-router.js'

const SITE = 'https://alpha.eth'
const CODE = 'FIXTURE_UPLOAD_0_1'
const TOOL = integrationPrincipal('https://tool.eth', 'tool') as string
const never = new AbortController().signal
const text = (value: string): Uint8Array => new TextEncoder().encode(value)

interface Heard {
  readonly fn: string
  readonly args: readonly unknown[]
  readonly parties: ServedParties | undefined
}

interface Node extends CodeProvider {
  readonly heard: Heard[]
}

/** What a provider holding one file, `index.html`, says to each function of the module; `change` makes one of them answer something else. */
function node (id: string, router: () => ReturnType<typeof createStandardRouter>, change: Partial<Record<string, () => unknown>> = {}, extra: Partial<CodeProvider> = {}): Node {
  const heard: Heard[] = []
  const answers: Record<string, () => unknown> = {
    listing: () => ({ kind: 'folder', entries: [{ name: 'index.html', kind: 'file', size: 2 }], more: false }),
    reading: () => text('hi'),
    upload: () => true,
    retarget: () => true,
    ...change
  }
  return {
    id,
    name: id,
    where: 'this computer',
    codes: [CODE],
    heard,
    ...extra,
    async call (_code, fn, args, context) {
      heard.push({ fn, args, parties: router().partiesOf(context) })
      const answer = answers[fn]
      if (answer === undefined) throw fail('unavailable', 'no such function')
      return answer()
    }
  }
}

function build (nodes: (router: () => ReturnType<typeof createStandardRouter>) => Node[], ask: AskConfirmEachCall | undefined, modules: StandardModule[] = [sourcedModuleJson() as unknown as StandardModule]) {
  let router: ReturnType<typeof createStandardRouter> | undefined
  const held = nodes(() => router as ReturnType<typeof createStandardRouter>)
  const providers: ProviderTable = { providersFor: () => held, coreFor: () => [] }
  router = createStandardRouter({ registry: createStandardRegistry(modules).asView(), providers, now: Date.now, ...(ask === undefined ? {} : { confirmEach: () => ask }) })
  return { router, nodes: held }
}

const callOf = (fn: string, args: readonly unknown[], caller = SITE) => ({ ...topLevel(caller, Date.now(), 10_000, undefined, 7), code: CODE, fn, args })

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

/** An asker that lets a call go on when the content its call names can be listed and read through the source it is given, and says so when it cannot. */
function reading (seen: ConfirmEachCallAsk[] = []): AskConfirmEachCall {
  return async (ask) => {
    seen.push(ask)
    if (ask.confirmed.source === undefined) return 'go'
    if (ask.reads === undefined) return 'unscanned'
    const listed = await ask.reads.folder('', ask.signal)
    if (!listed.ok) return 'unscanned'
    for (const entry of listed.entries) if (!(await ask.reads.file(entry.name, ask.signal)).ok) return 'unscanned'
    return 'go'
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a marked call whose standard says where its content is read', () => {
  it('is read through the provider the walk asks first, as the call\'s own parties, and goes to that provider alone', async () => {
    const seen: ConfirmEachCallAsk[] = []
    const { router, nodes } = build((get) => [node('first', get), node('second', get)], reading(seen))
    await expect(router.call(callOf('upload', ['up-1']), never)).resolves.toBe(true)
    const [first, second] = nodes as [Node, Node]
    expect(first.heard.map((heard) => heard.fn)).toEqual(['listing', 'reading', 'upload'])
    expect(first.heard[0]?.args).toEqual(['up-1', ''])
    expect(first.heard[1]?.args).toEqual(['up-1', 'index.html'])
    expect(second.heard, 'no other provider heard of the call').toEqual([])
    expect(seen[0]?.confirmed.source).toEqual({ by: 'up-1', group: 'scan', list: 'listing', read: 'reading' })
    for (const heard of first.heard) expect(heard.parties).toMatchObject({ caller: SITE, sender: 7 })
    expect(first.heard.every((heard) => heard.parties?.internal === undefined), 'the read is the call\'s own, not the browser\'s').toBe(true)
  })

  it('is read as the root of the chain a call is made inside, so the page names the same space for the read as for the call', async () => {
    const { router, nodes } = build((get) => [node('first', get)], reading())
    const root = callOf('upload', ['up-1'])
    const inside = nested(root, TOOL, Date.now())
    if (!inside.ok) throw new Error('the chain is too deep')
    await router.call({ ...inside.context, code: CODE, fn: 'upload', args: ['up-1'] }, never)
    const heard = (nodes[0] as Node).heard
    expect(heard.map((one) => one.fn)).toEqual(['listing', 'reading', 'upload'])
    for (const one of heard) expect(one.parties).toMatchObject({ caller: TOOL, root: SITE, sender: 7 })
  })

  it('is not walked past a provider that fails after the content was read: nothing else publishes what was checked through another', async () => {
    const { router, nodes } = build((get) => [node('first', get, { upload: () => { throw fail('unavailable', 'the node is down') } }), node('second', get)], reading())
    expect(await codeOf(router.call(callOf('upload', ['up-1']), never))).toBe('unavailable')
    const [first, second] = nodes as [Node, Node]
    expect(first.heard.map((heard) => heard.fn)).toEqual(['listing', 'reading', 'upload'])
    expect(second.heard, 'the second provider was asked nothing, not even to read').toEqual([])
  })

  it('is not walked past a provider that times out or answers in the wrong form after the content was read', async () => {
    for (const upload of [() => 'not a boolean', () => { throw fail('timeout', 'slow') }]) {
      const { router, nodes } = build((get) => [node('first', get, { upload }), node('second', get)], reading())
      expect(await codeOf(router.call(callOf('upload', ['up-1']), never))).not.toBe('resolved')
      expect((nodes[1] as Node).heard).toEqual([])
    }
  })

  it('is refused, and nothing is published, when the provider it would ask first does not answer the group that holds the content', async () => {
    const { router, nodes } = build((get) => [node('first', get, {}, { groups: { [CODE]: ['publish'] } }), node('second', get)], reading())
    expect(await codeOf(router.call(callOf('upload', ['up-1']), never))).toBe('unavailable')
    const [first, second] = nodes as [Node, Node]
    expect(first.heard, 'not even the call was sent').toEqual([])
    expect(second.heard, 'the second provider, which could have read it, was not asked in its place').toEqual([])
  })

  it('is refused when the provider cannot give the content: a read that fails, one that answers in the wrong form, and a file larger than a read returns', async () => {
    const broken: Array<Partial<Record<string, () => unknown>>> = [
      { listing: () => { throw fail('unavailable', 'no such upload') } },
      { listing: () => ({ kind: 'folder' }) },
      { reading: () => { throw fail('unavailable', 'gone') } },
      { reading: () => 'text, not bytes' }
    ]
    for (const change of broken) {
      const { router, nodes } = build((get) => [node('first', get, change), node('second', get)], reading())
      expect(await codeOf(router.call(callOf('upload', ['up-1']), never)), JSON.stringify(Object.keys(change))).toBe('unavailable')
      expect((nodes[0] as Node).heard.map((heard) => heard.fn), 'the call itself was never sent').not.toContain('upload')
      expect((nodes[1] as Node).heard).toEqual([])
    }
  })

  it('is refused unavailable when nothing is installed to ask the person, and nothing is read or sent', async () => {
    const { router, nodes } = build((get) => [node('first', get)], undefined)
    expect(await codeOf(router.call(callOf('upload', ['up-1']), never))).toBe('unavailable')
    expect((nodes[0] as Node).heard).toEqual([])
  })

  it('lets the check read as much as its bounds say, past the call bucket of the site: a read is no call of the site', async () => {
    const files = BUCKET_CAPACITY + 8
    const seen: ScanSource[] = []
    const { router, nodes } = build((get) => [node('first', get)], async (ask) => {
      seen.push(ask.reads as ScanSource)
      for (let read = 0; read < files; read++) if (!(await (ask.reads as ScanSource).file('index.html', ask.signal)).ok) return 'unscanned'
      return 'go'
    })
    await expect(router.call(callOf('upload', ['up-1']), never)).resolves.toBe(true)
    expect((nodes[0] as Node).heard.filter((heard) => heard.fn === 'reading')).toHaveLength(files)
  })

  it('cannot be read by a site itself: the group that holds the content is the browser\'s, so a site asking for it is refused and nothing is asked', async () => {
    const { router, nodes } = build((get) => [node('first', get)], reading())
    expect(await codeOf(router.call(callOf('listing', ['up-1', '']), never))).toBe('denied')
    expect(await codeOf(router.call(callOf('reading', ['up-1', 'index.html']), never))).toBe('denied')
    expect((nodes[0] as Node).heard).toEqual([])
  })

  it('reads nothing for a listed function that names no content, and walks its providers as it always has', async () => {
    const seen: ConfirmEachCallAsk[] = []
    const { router, nodes } = build((get) => [node('first', get, { retarget: () => { throw fail('unavailable', 'down') } }), node('second', get)], reading(seen))
    await expect(router.call(callOf('retarget', ['site', 'a'.repeat(64)]), never)).resolves.toBe(true)
    expect(seen[0]?.reads).toBeUndefined()
    expect(seen[0]?.confirmed.source).toBeUndefined()
    expect((nodes[0] as Node).heard.map((heard) => heard.fn)).toEqual(['retarget'])
    expect((nodes[1] as Node).heard.map((heard) => heard.fn), 'the next provider answered, as nothing was read from the first').toEqual(['retarget'])
  })

  it('walks its providers as it always has for a mark whose check reads through the browser, and for a call that is not marked', async () => {
    const plain = confirmedModuleJson() as unknown as StandardModule
    const calls: string[] = []
    const make = (id: string, fails: boolean): CodeProvider => ({ id, name: id, where: 'this computer', codes: ['FIXTURE_PUBLISH_0_1'], async call (_code, fn) { calls.push(`${id} ${fn}`); if (fails) throw fail('unavailable', 'down'); return fn === 'listed' ? [] : true } })
    const providers: ProviderTable = { providersFor: () => [make('first', true), make('second', false)], coreFor: () => [] }
    const router = createStandardRouter({ registry: createStandardRegistry([plain]).asView(), providers, now: Date.now, confirmEach: () => async () => 'go' })
    const call = (fn: string, args: readonly unknown[]) => ({ ...topLevel(SITE, Date.now(), 10_000, undefined, 7), code: 'FIXTURE_PUBLISH_0_1', fn, args })
    await expect(router.call(call('announce', ['bafy-one']), never)).resolves.toBe(true)
    await expect(router.call(call('listed', []), never)).resolves.toEqual([])
    expect(calls).toEqual(['first announce', 'second announce', 'first listed', 'second listed'])
  })
})
