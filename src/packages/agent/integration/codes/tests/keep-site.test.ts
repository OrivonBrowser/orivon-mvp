import { IDBFactory } from 'fake-indexeddb'
import { validateToolArguments } from '@earendil-works/pi-ai'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { describe, expect, it } from 'vitest'
import { AGENT_MODES } from '../../../../../contracts/index.js'
import type { AgentMode, CodeHandle } from '../../../../../contracts/index.js'
import { toolWords } from '../../modes.js'
import { carRoot } from '../../../../ipfs/library/car-root.js'
import { blocksOfCar, carOfDag } from '../../../../ipfs/library/tests/car.test-helpers.js'
import { buildDag } from '../../../../ipfs/library/tests/dag.test-helpers.js'
import { MAX_WORKSPACE_FILES } from '../../workspace/bounds.js'
import { createCodeAccess } from '../access.js'
import { NO_CODE_COUNTS, idbCountStorage, openCodeCounter } from '../counts.js'
import { KEEP_SITE_TOOL, keepSiteAsks, keepSiteTool } from '../keep-site.js'
import type { KeepLimits } from '../keep-site.js'
import type { FolderSource } from '../site-folder.js'
import { moduleOf } from '../modules.js'
import type { CallOutcome } from '../results.js'
import { recordingHandle, refusedWith } from './fixture.js'
import type { Recorded } from './fixture.js'
import { SITE, inFolder, workspace } from './site-support.js'

const MODULE = moduleOf('IPFS_0_2')
if (MODULE === undefined) throw new Error('the IPFS code has no definition')

const SENTINEL = 'secret-looking-sentinel'

interface Node {
  readonly handle: CodeHandle
  readonly calls: Recorded[]
  /** The bytes of every importChunk call so far, in order. */
  readonly chunks: () => Uint8Array[]
}

/** The three import functions of the code over a node that grants parts of `chunkBytes`, answers what the real one answers, and refuses where `refuse` says. */
function node (options: { chunkBytes?: number, refuse?: { fn: string, code: string }, answer?: Partial<Record<string, (call: Recorded, received: number) => unknown>> } = {}): Node {
  let received = 0
  const calls: Recorded[] = []
  const sent: Uint8Array[] = []
  const { handle } = recordingHandle(['importBegin', 'importChunk', 'importEnd'], (call) => {
    calls.push(call)
    if (options.refuse?.fn === call.fn) return refusedWith(options.refuse.code)
    const custom = options.answer?.[call.fn]
    if (call.fn === 'importChunk') {
      const bytes = call.args[1] as Uint8Array
      sent.push(bytes)
      received += bytes.length
    }
    if (custom !== undefined) return custom(call, received)
    switch (call.fn) {
      case 'importBegin': return { chunkBytes: options.chunkBytes ?? 983_040 }
      case 'importChunk': return { received }
      default: {
        const car = Uint8Array.from(sent.flatMap((part) => [...part]))
        const root = carRoot(car)
        return { cid: root.ok ? root.cid : '', bytes: car.length }
      }
    }
  })
  return { handle: { ...handle, code: 'IPFS_0_2' } as unknown as CodeHandle, calls, chunks: () => sent }
}

interface Kept {
  readonly text: string
  readonly card: string
  readonly isError: boolean
  /** Whether the result tells the task that the person said no. */
  readonly declined: boolean
}

async function keeping (store: FolderSource, handle: CodeHandle, args: Record<string, unknown> = {}, options: { limits?: Partial<KeepLimits>, signal?: AbortSignal, counted?: (outcome: CallOutcome) => void, mode?: () => Promise<AgentMode> } = {}): Promise<Kept> {
  let next = 0
  const tool = keepSiteTool(handle, MODULE as NonNullable<typeof MODULE>, { files: store, counted: (_code, outcome) => { options.counted?.(outcome) }, newId: () => `keep-${String(++next)}`, ...(options.limits === undefined ? {} : { limits: options.limits }), ...(options.mode === undefined ? {} : { mode: options.mode }) })
  if (tool === null) throw new Error('no tool')
  const valid = validateToolArguments(tool, { type: 'toolCall', id: 'c1', name: KEEP_SITE_TOOL, arguments: args as never })
  const result = await tool.execute('c1', valid, options.signal)
  const block = result.content[0]
  const details = result.details as { card?: string, declined?: unknown } | undefined
  return { text: block?.type === 'text' ? block.text : '', card: details?.card ?? '', isError: result.isError === true, declined: details?.declined === true }
}

const functionsOf = (calls: readonly Recorded[]): string[] => calls.map((call) => call.fn)

describe('the tool that keeps a folder of the workspace', () => {
  it('is made only for a handle that holds all three import functions, and says in the description what the model must and must not do', async () => {
    const store = await workspace()
    const full = node().handle
    const tool = keepSiteTool(full, MODULE, { files: store, counted: () => {} })
    expect(tool?.name).toBe('keep_site')
    expect(tool?.description).toContain('you never write or read the bytes')
    expect(tool?.description).toContain('importBegin, importChunk, importEnd')
    expect(tool?.description).toContain('at most 100 files and 32 MiB')
    expect(tool?.description).toContain('Nothing is announced')
    for (const left of ['importBegin', 'importChunk', 'importEnd']) {
      const { handle } = recordingHandle(['importBegin', 'importChunk', 'importEnd'].filter((fn) => fn !== left))
      expect(keepSiteTool(handle, MODULE, { files: store, counted: () => {} }), left).toBeNull()
    }
  })

  it('takes a folder or none, as the model writes them', async () => {
    const store = await workspace()
    const tool = keepSiteTool(node().handle, MODULE, { files: store, counted: () => {} }) as AgentTool<any>
    expect(() => validateToolArguments(tool, { type: 'toolCall', id: 'c1', name: 'keep_site', arguments: {} })).not.toThrow()
    expect(() => validateToolArguments(tool, { type: 'toolCall', id: 'c1', name: 'keep_site', arguments: { folder: 'garden/dist' } })).not.toThrow()
    expect(JSON.stringify(tool.parameters)).not.toContain('required')
  })

  describe('what its calls ask, in the mode the agent is in', () => {
    it('is the strictest of the three calls it makes, read from the code\'s own definition, and the tool describes itself in Manual', async () => {
      const store = await workspace()
      const tool = keepSiteTool(node().handle, MODULE, { files: store, counted: () => {} }) as AgentTool<any>
      const asks = keepSiteAsks(tool)
      expect(asks).toMatchObject({ floor: 'gate', effect: 'local' })
      expect(tool.description).toBe(toolWords('manual', asks as NonNullable<typeof asks>))
      expect(tool.description).toContain('Name those three functions of IPFS_0_2 in the plan')
    })

    it('says nothing of a question where the mode asks none of the three calls, and says the mode refuses them in Plan', async () => {
      const store = await workspace()
      const asks = keepSiteAsks(keepSiteTool(node().handle, MODULE, { files: store, counted: () => {} }) as AgentTool<any>)
      expect(asks).toBeDefined()
      const words = (mode: AgentMode): string => toolWords(mode, asks as NonNullable<typeof asks>)
      expect(words('edits')).toBe((asks as NonNullable<typeof asks>).base)
      expect(words('auto')).toBe((asks as NonNullable<typeof asks>).base)
      expect(words('plan')).toContain('refused with no question')
      expect(words('manual')).toContain('the person confirms each of those calls')
    })

    it('is known for no tool this file did not make', () => {
      expect(keepSiteAsks({ name: 'other' } as never)).toBeUndefined()
    })

    it.each(AGENT_MODES)('tells a refusal of the first call as the mode\'s in Plan and as the person\'s no in every other mode: %s', async (mode) => {
      const store = await workspace(inFolder('site/dist', SITE))
      const one = node({ refuse: { fn: 'importBegin', code: 'denied' } })
      const kept = await keeping(store, one.handle, { folder: 'site/dist' }, { mode: async () => mode })
      expect(kept.isError).toBe(true)
      if (mode === 'plan') {
        expect(kept.text).toContain('Plan mode')
        expect(kept.card).toBe('not kept: refused: Plan mode')
        expect(kept.declined).toBe(false)
      } else {
        expect(kept.text).toContain('the person did not allow it')
        expect(kept.card).toBe('not kept: refused: the person did not allow it')
        expect(kept.declined).toBe(true)
      }
    })
  })

  describe('the content id it makes', () => {
    it('is the one the tests\' own DAG builder gives the files of the folder', async () => {
      const store = await workspace(inFolder('garden/dist', SITE))
      const kept = await keeping(store, node().handle, { folder: 'garden/dist' })
      expect(kept.isError).toBe(false)
      expect(kept.text).toContain((await buildDag(SITE)).root.toString())
    })

    it('is the same twice, and the same again after a file is renamed and renamed back', async () => {
      const store = await workspace(inFolder('garden/dist', SITE))
      const cids: string[] = []
      const nodeOf = (): Node => node()
      const keepOnce = async (): Promise<void> => {
        const one = nodeOf()
        const kept = await keeping(store, one.handle, { folder: 'garden/dist' })
        cids.push(/content id is (\S+)\./.exec(kept.text)?.[1] ?? '')
      }
      await keepOnce()
      await keepOnce()
      const step = { task: 't1', step: 1, note: 'rename' }
      const renamed = Object.fromEntries(Object.entries(SITE).map(([path, text]) => [path === 'style.css' ? 'main.css' : path, text]))
      await store.replaceFolder('garden/dist', Object.entries(renamed).map(([path, text]) => ({ path: `garden/dist/${path}`, text })), step)
      await keepOnce()
      await store.replaceFolder('garden/dist', Object.entries(SITE).map(([path, text]) => ({ path: `garden/dist/${path}`, text })), { ...step, step: 2 })
      await keepOnce()
      expect(cids[0]).toBe(cids[1])
      expect(cids[2]).not.toBe(cids[0])
      expect(cids[3]).toBe(cids[0])
      expect(cids[0]).toBe((await buildDag(SITE)).root.toString())
    })
  })

  describe('the calls it makes', () => {
    it('are importBegin, then every part in order and no larger than the node said a part may be, then importEnd, all under one import id', async () => {
      const files = { 'index.html': 'x'.repeat(3000), 'video.txt': 'y'.repeat(5000) }
      const store = await workspace(inFolder('site/dist', files))
      const one = node({ chunkBytes: 1200 })
      const kept = await keeping(store, one.handle, { folder: 'site/dist' })
      expect(kept.isError).toBe(false)
      const car = carOfDag(await buildDag(files))
      expect(functionsOf(one.calls)).toEqual(['importBegin', ...one.chunks().map(() => 'importChunk'), 'importEnd'])
      expect(one.chunks().length).toBe(Math.ceil(car.length / 1200))
      expect(one.chunks().every((part, at) => part.length <= 1200 && (at === one.chunks().length - 1 || part.length === 1200))).toBe(true)
      expect(Uint8Array.from(one.chunks().flatMap((part) => [...part]))).toEqual(car)
      expect(one.calls[0]?.args).toEqual(['keep-1', car.length])
      expect(one.calls.map((call) => call.args[0])).toEqual(Array.from({ length: one.calls.length }, () => 'keep-1'))
      expect(new Set(blocksOfCar(Uint8Array.from(one.chunks().flatMap((part) => [...part]))).map(([cid]) => cid))).toEqual(new Set((await buildDag(files)).blocks.keys()))
    })

    it('send each part as a copy of its own, so a part carries no more than its own bytes across', async () => {
      const store = await workspace(inFolder('site/dist', { 'index.html': 'x'.repeat(4000) }))
      const one = node({ chunkBytes: 1000 })
      await keeping(store, one.handle, { folder: 'site/dist' })
      expect(one.chunks().length).toBeGreaterThan(2)
      for (const part of one.chunks()) expect(part.buffer.byteLength).toBe(part.byteLength)
    })

    it('open a new import under a new id each time', async () => {
      const store = await workspace(inFolder('site/dist', SITE))
      const ids = new Set<unknown>()
      for (let run = 0; run < 3; run++) {
        const one = node()
        const tool = keepSiteTool(one.handle, MODULE, { files: store, counted: () => {} }) as AgentTool<any>
        await tool.execute('c1', { folder: 'site/dist' })
        ids.add(one.calls[0]?.args[0])
      }
      expect(ids.size).toBe(3)
      for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
    })

    it('are counted as calls of the code, one for each, and by how each ended', async () => {
      const store = await workspace(inFolder('site/dist', SITE))
      const outcomes: CallOutcome[] = []
      await keeping(store, node().handle, { folder: 'site/dist' }, { counted: (outcome) => outcomes.push(outcome) })
      expect(outcomes).toEqual(['ok', 'ok', 'ok'])
      const refused: CallOutcome[] = []
      await keeping(store, node({ refuse: { fn: 'importChunk', code: 'denied' } }).handle, { folder: 'site/dist' }, { counted: (outcome) => refused.push(outcome) })
      expect(refused).toEqual(['ok', 'denied'])
    })
  })

  describe('what the model is told', () => {
    it('is the content id, the files and the bytes, and nothing of the files', async () => {
      const store = await workspace(inFolder('garden/dist', SITE))
      const kept = await keeping(store, node().handle, { folder: 'garden/dist' })
      const bytes = Object.values(SITE).reduce((sum, text) => sum + Buffer.byteLength(text), 0)
      const cid = (await buildDag(SITE)).root.toString()
      expect(kept.isError).toBe(false)
      expect(kept.text).toBe(`Kept garden/dist on this computer: 3 files, ${String(bytes)} bytes. Its content id is ${cid}. Nothing was announced to anyone.`)
      expect(kept.card).toBe(`kept 3 files, ${String(bytes)} bytes`)
      for (const said of [kept.text, kept.card]) {
        expect(said).not.toContain(SENTINEL)
        expect(said).not.toContain('Garden notes')
        expect(said).not.toContain('index.html')
      }
    })

    it('says one file in the singular', async () => {
      const store = await workspace({ 'only/dist/index.html': 'a' })
      expect((await keeping(store, node().handle, { folder: 'only/dist' })).text).toContain('1 file, 1 byte.')
    })
  })

  describe('the folder', () => {
    it('is the one build output there is when none is named', async () => {
      const store = await workspace({ ...inFolder('garden/dist', SITE), 'garden/src/main.js': 'code', 'notes.txt': 'not a site' })
      const one = node()
      const kept = await keeping(store, one.handle)
      expect(kept.isError).toBe(false)
      expect(kept.text).toContain('Kept garden/dist')
      expect(kept.text).toContain((await buildDag(SITE)).root.toString())
    })

    it('is asked for, and nothing is called, when none is named and there is no build output or more than one', async () => {
      const none = node()
      const nothing = await keeping(await workspace({ 'garden/index.html': 'x' }), none.handle)
      expect(nothing.isError).toBe(true)
      expect(nothing.text).toContain('There is no build output to keep')
      const two = node()
      const both = await keeping(await workspace({ 'a/dist/index.html': 'x', 'b/dist/index.html': 'y', 'dist/index.html': 'z' }), two.handle)
      expect(both.isError).toBe(true)
      expect(both.text).toContain('More than one folder holds a build output (a/dist, b/dist, dist)')
      expect([...none.calls, ...two.calls]).toEqual([])
    })

    it('is checked by the workspace\'s own path rules, and a path outside the workspace is refused before any call', async () => {
      const store = await workspace(inFolder('garden/dist', SITE))
      for (const folder of ['../garden/dist', '/garden/dist', 'garden/../dist', 'C:/garden', 'garden\\dist', 'garden//dist']) {
        const one = node()
        const kept = await keeping(store, one.handle, { folder })
        expect(kept.isError, folder).toBe(true)
        expect(kept.card, folder).toBe('not kept: not a folder of the workspace')
        expect(one.calls, folder).toEqual([])
      }
    })

    it('holds files, or the tool says so and calls nothing', async () => {
      const one = node()
      const kept = await keeping(await workspace({ 'garden/dist/index.html': 'x' }), one.handle, { folder: 'garden/nothing' })
      expect(kept.isError).toBe(true)
      expect(kept.text).toContain('There are no files in "garden/nothing"')
      expect(one.calls).toEqual([])
    })
  })

  describe('the bounds', () => {
    /** A workspace that claims to hold `count` files of `each` bytes, since the real one cannot hold more than its own bounds. */
    const claiming = (count: number, each: number): FolderSource => ({
      files: async () => Array.from({ length: count }, (_, at) => ({ path: `big/dist/f${String(at)}.txt`, bytes: each })),
      read: async () => 'x'.repeat(each)
    })

    it('are the workspace\'s file count and the code\'s own largest import, and a folder past either is refused in words before any call', async () => {
      const files = node()
      const many = await keeping(claiming(MAX_WORKSPACE_FILES + 1, 1), files.handle, { folder: 'big/dist' })
      expect(many.isError).toBe(true)
      expect(many.text).toBe(`"big/dist" holds ${String(MAX_WORKSPACE_FILES + 1)} files, and a folder is kept with at most ${String(MAX_WORKSPACE_FILES)} files. Nothing was kept.`)
      const heavy = node()
      const large = await keeping(claiming(2, 17 * 1024 * 1024), heavy.handle, { folder: 'big/dist' })
      expect(large.isError).toBe(true)
      expect(large.text).toBe(`"big/dist" holds ${String(34 * 1024 * 1024)} bytes, more than the 32 MiB one import takes. Nothing was kept.`)
      expect([...files.calls, ...heavy.calls]).toEqual([])
    })

    it('allow a folder exactly at the file count', async () => {
      const one = node()
      const kept = await keeping(await workspace(Object.fromEntries(Array.from({ length: 4 }, (_, at) => [`s/dist/f${String(at)}.txt`, 'x']))), one.handle, { folder: 's/dist' }, { limits: { files: 4 } })
      expect(kept.isError).toBe(false)
      expect(functionsOf(one.calls)[0]).toBe('importBegin')
    })

    it('hold the CAR as well as the files: a folder whose files fit but whose import does not is refused before any call', async () => {
      const store = await workspace(inFolder('site/dist', SITE))
      const bytes = Object.values(SITE).reduce((sum, text) => sum + Buffer.byteLength(text), 0)
      const one = node()
      const kept = await keeping(store, one.handle, { folder: 'site/dist' }, { limits: { carBytes: bytes + 10 } })
      expect(kept.isError).toBe(true)
      expect(kept.text).toMatch(/^"site\/dist" comes to \d+ bytes as one import, more than the \d+ bytes an import takes\. Nothing was kept\.$/)
      expect(one.calls).toEqual([])
    })
  })

  describe('a no, and the other ways a keep ends short', () => {
    it('is Not now on the first call: no part is sent, nothing is ended, and the model is told the person did not allow it', async () => {
      const store = await workspace(inFolder('site/dist', SITE))
      const one = node({ refuse: { fn: 'importBegin', code: 'denied' } })
      const kept = await keeping(store, one.handle, { folder: 'site/dist' })
      expect(functionsOf(one.calls)).toEqual(['importBegin'])
      expect(one.chunks()).toEqual([])
      expect(kept.isError).toBe(true)
      expect(kept.text).toBe('Nothing was kept. The call was refused: the person did not allow it. Do not make it again; go on without it, or tell the person what you could not do.')
      expect(kept.card).toBe('not kept: refused: the person did not allow it')
      expect(kept.declined).toBe(true)
    })

    it('is Not now on a part: no later part is sent and the import is not ended', async () => {
      const store = await workspace(inFolder('site/dist', { 'index.html': 'x'.repeat(4000) }))
      const one = node({ chunkBytes: 1000, refuse: { fn: 'importChunk', code: 'denied' } })
      const kept = await keeping(store, one.handle, { folder: 'site/dist' })
      expect(functionsOf(one.calls)).toEqual(['importBegin', 'importChunk'])
      expect(kept.isError).toBe(true)
      expect(kept.declined).toBe(true)
    })

    it('is Not now on the end', async () => {
      const store = await workspace(inFolder('site/dist', SITE))
      const one = node({ refuse: { fn: 'importEnd', code: 'denied' } })
      const kept = await keeping(store, one.handle, { folder: 'site/dist' })
      expect(functionsOf(one.calls)).toEqual(['importBegin', 'importChunk', 'importEnd'])
      expect(kept.isError).toBe(true)
      expect(kept.text).toContain('Nothing was kept.')
      expect(kept.declined).toBe(true)
    })

    it('tells a stop apart from a no, and hands on the message of a node that would not take it', async () => {
      const store = await workspace(inFolder('site/dist', SITE))
      const stopped = await keeping(store, node({ refuse: { fn: 'importBegin', code: 'closed' } }).handle, { folder: 'site/dist' })
      expect(stopped.card).toBe('not kept: ended: the agent was stopped')
      const taken = await keeping(store, node({ refuse: { fn: 'importEnd', code: 'invalid' } }).handle, { folder: 'site/dist' })
      expect(taken.text).toBe('Nothing was kept. The browser did not take the folder as an import. The message that came with it: "refused"')
      const unavailable = await keeping(store, node({ refuse: { fn: 'importBegin', code: 'unavailable' } }).handle, { folder: 'site/dist' })
      expect(unavailable.card).toBe('not kept: failed: nothing could answer')
      expect([stopped.declined, taken.declined, unavailable.declined]).toEqual([false, false, false])
    })

    it('is a stop: no call is made once the agent is stopped, and none after the stop that comes between two', async () => {
      const store = await workspace(inFolder('site/dist', SITE))
      const before = node()
      const stopped = new AbortController()
      stopped.abort()
      const early = await keeping(store, before.handle, { folder: 'site/dist' }, { signal: stopped.signal })
      expect(early.isError).toBe(true)
      expect(early.text).toBe('Nothing was kept: the agent was stopped.')
      expect(before.calls).toEqual([])
      const midway = new AbortController()
      const between = node({ chunkBytes: 100, answer: { importChunk: (_call, received) => { midway.abort(); return { received } } } })
      const cut = await keeping(await workspace(inFolder('site/dist', { 'index.html': 'x'.repeat(2000) })), between.handle, { folder: 'site/dist' }, { signal: midway.signal })
      expect(cut.isError).toBe(true)
      expect(functionsOf(between.calls)).toEqual(['importBegin', 'importChunk'])
    })

    it('is a node that counts the bytes otherwise than they were sent, or keeps another content id, or names no part size: the folder is not called kept', async () => {
      const store = await workspace(inFolder('site/dist', SITE))
      const miscounted = await keeping(store, node({ answer: { importChunk: () => ({ received: 1 }) } }).handle, { folder: 'site/dist' })
      expect(miscounted.text).toContain('did not count the bytes it was sent')
      const elsewhere = await keeping(store, node({ answer: { importEnd: () => ({ cid: 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq', bytes: 1 }) } }).handle, { folder: 'site/dist' })
      expect(elsewhere.isError).toBe(true)
      expect(elsewhere.text).toBe('The browser kept the folder under another content id than the one it was sent as. Do not publish it.')
      const unsized = node({ answer: { importBegin: () => ({ chunkBytes: 0 }) } })
      const none = await keeping(store, unsized.handle, { folder: 'site/dist' })
      expect(none.text).toContain('did not say how large a part it takes')
      expect(functionsOf(unsized.calls)).toEqual(['importBegin'])
    })

    it('is a workspace that cannot be read: the model is told to try again and nothing was called', async () => {
      const one = node()
      const kept = await keeping({ files: async () => { throw new Error('closed') }, read: async () => undefined }, one.handle, { folder: 'site/dist' })
      expect(kept.isError).toBe(true)
      expect(kept.text).toBe('The folder could not be kept just now. Nothing was kept; try again.')
      expect(one.calls).toEqual([])
    })

    it('is a file that went while the folder was read', async () => {
      const one = node()
      const kept = await keeping({ files: async () => [{ path: 'site/dist/a.txt', bytes: 1 }], read: async () => undefined }, one.handle, { folder: 'site/dist' })
      expect(kept.text).toBe('A file of the folder changed while it was read. Nothing was kept; try again.')
      expect(one.calls).toEqual([])
    })
  })

  describe('among the tools of a task', () => {
    const begin = async (granted: CodeHandle | null, files: FolderSource | undefined) => {
      const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
      const access = createCodeAccess({ use: async (codes) => codes.map((code) => code === 'IPFS_0_2' ? granted : null), plan: async () => {} }, counter, undefined, files)
      return { tools: (await access.tools()).tools, counter }
    }

    it('is offered beside the functions of the code and before the plan tool, and only with a workspace to read', async () => {
      const store = await workspace()
      const { handle } = node()
      const names = (await begin(handle, store)).tools.map((tool) => tool.name)
      expect(names).toEqual(['IPFS_0_2__importBegin', 'IPFS_0_2__importChunk', 'IPFS_0_2__importEnd', 'keep_site', 'plan'])
      expect((await begin(handle, undefined)).tools.map((tool) => tool.name)).not.toContain('keep_site')
    })

    it('is not offered when the person left the import functions off, or the code off', async () => {
      const store = await workspace()
      const { handle } = recordingHandle(['get', 'add'])
      expect((await begin({ ...handle, code: 'IPFS_0_2' } as unknown as CodeHandle, store)).tools.map((tool) => tool.name)).toEqual(['IPFS_0_2__get', 'IPFS_0_2__add', 'plan'])
      expect((await begin(null, store)).tools).toEqual([])
    })

    it('counts the calls it makes under the code, beside the calls a model makes of the same functions', async () => {
      const store = await workspace(inFolder('site/dist', SITE))
      const { handle } = node()
      const { tools, counter } = await begin(handle, store)
      await tools.find((tool) => tool.name === 'keep_site')?.execute('c1', { folder: 'site/dist' })
      expect(counter.usage().calls['IPFS_0_2']).toEqual({ ...NO_CODE_COUNTS.calls['IPFS_0_2'], ok: 3 })
    })
  })
})
