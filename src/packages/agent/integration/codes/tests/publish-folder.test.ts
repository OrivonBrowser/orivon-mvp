import { validateToolArguments } from '@earendil-works/pi-ai'
import { describe, expect, it } from 'vitest'
import type { AgentMode, CodeHandle } from '../../../../../contracts/index.js'
import { tarOf } from '../../../../../protocols/tar/site-tar.js'
import { createCodeAccess } from '../access.js'
import { NO_CODE_COUNTS, idbCountStorage, openCodeCounter } from '../counts.js'
import { moduleOf } from '../modules.js'
import { PUBLISH_FOLDER_TOOL, UPLOAD_FUNCTIONS, publishFolderAsks, publishFolderTool } from '../publish-folder.js'
import { CHECK_SENT_BACK_CARD, MAX_SAID_CHARS, REFUSED_CARD } from '../results.js'
import type { CallOutcome } from '../results.js'
import { recordingHandle, refusedWith } from './fixture.js'
import type { Recorded } from './fixture.js'
import { SITE, inFolder, workspace } from './site-support.js'
import { IDBFactory } from 'fake-indexeddb'

const MODULE = moduleOf('SWARM_0_4')
if (MODULE === undefined) throw new Error('the Swarm code has no definition')

const REFERENCE = 'ab'.repeat(32)
const DONE = { verdict: 'ok', reference: REFERENCE, bytes: 9, files: 3 }

interface Node {
  readonly handle: CodeHandle
  readonly calls: Recorded[]
  readonly sent: () => Uint8Array
}

/** The four upload calls over a node that counts what it is sent, answering `upload` and `uploadStatus` with what `answers` gives, in order. */
function node (answers: readonly unknown[] = [DONE], refuse?: { fn: string, error: Error }): Node {
  const calls: Recorded[] = []
  const parts: Uint8Array[] = []
  let received = 0
  let next = 0
  const { handle } = recordingHandle(UPLOAD_FUNCTIONS, (call) => {
    calls.push(call)
    if (refuse?.fn === call.fn) return refuse.error
    if (call.fn === 'uploadBegin') return { accepted: true }
    if (call.fn === 'uploadChunk') {
      const bytes = call.args[1] as Uint8Array
      parts.push(bytes)
      received += bytes.length
      return { received }
    }
    return answers[next++]
  })
  return { handle: { ...handle, code: 'SWARM_0_4' } as unknown as CodeHandle, calls, sent: () => Uint8Array.from(parts.flatMap((part) => [...part])) }
}

async function publishing (handle: CodeHandle, files: Record<string, string> = inFolder('garden/dist', SITE), options: { mode?: AgentMode, counted?: CallOutcome[], signal?: AbortSignal, limits?: { carBytes?: number } } = {}): Promise<{ text: string, card: string, isError: boolean, declined: boolean }> {
  const store = await workspace(files)
  const tool = publishFolderTool(handle, MODULE as NonNullable<typeof MODULE>, { files: store, counted: (_code, outcome) => { options.counted?.push(outcome) }, newId: () => 'publish-1', ...(options.limits === undefined ? {} : { limits: options.limits }), ...(options.mode === undefined ? {} : { mode: async () => options.mode as AgentMode }) })
  if (tool === null) throw new Error('no tool')
  const valid = validateToolArguments(tool, { type: 'toolCall', id: 'c1', name: PUBLISH_FOLDER_TOOL, arguments: {} })
  const result = await tool.execute('c1', valid, options.signal)
  const block = result.content[0]
  const details = result.details as { card?: string, declined?: unknown } | undefined
  return { text: block?.type === 'text' ? block.text : '', card: details?.card ?? '', isError: result.isError === true, declined: details?.declined === true }
}

const archiveOfSite = (): Uint8Array => tarOf(Object.entries(SITE).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text) })))

describe('publishing a folder to Swarm', () => {
  it('sends one ustar archive of the folder with uploadBegin, uploadChunk and upload, and answers the reference', async () => {
    const swarm = node()
    const counted: CallOutcome[] = []
    const result = await publishing(swarm.handle, undefined, { counted })
    expect(swarm.calls.map((call) => call.fn)).toEqual(['uploadBegin', 'uploadChunk', 'upload'])
    const archive = archiveOfSite()
    expect(swarm.calls[0]?.args).toEqual(['publish-1', archive.length])
    expect(swarm.sent()).toEqual(archive)
    expect(result).toEqual({ text: expect.stringContaining(`Its Swarm reference is ${REFERENCE}`), card: expect.stringContaining('published 3 files'), isError: false, declined: false })
    expect(counted).toEqual(['ok', 'ok', 'ok'])
  })

  it('cuts an archive longer than one piece into pieces of the most the code carries', async () => {
    const swarm = node()
    await publishing(swarm.handle, Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`garden/dist/big${String(at)}.txt`, 'x'.repeat(100_000)])))
    expect(swarm.calls.filter((call) => call.fn === 'uploadChunk').map((call) => (call.args[1] as Uint8Array).length)).toEqual([983_040, expect.any(Number)])
  })

  it('follows an upload that goes on with uploadStatus until it ends', async () => {
    const swarm = node([{ verdict: 'uploading', state: 'sending' }, { verdict: 'uploading', state: 'paused' }, DONE])
    const result = await publishing(swarm.handle)
    expect(swarm.calls.map((call) => call.fn)).toEqual(['uploadBegin', 'uploadChunk', 'upload', 'uploadStatus', 'uploadStatus'])
    expect(result.text).toContain(REFERENCE)
  })

  it.each(['declined', 'dismissed', 'exclude', 'ask-agent'])('reads a %s verdict of the browser\'s question as the person\'s no, told to the model as answered', async (verdict) => {
    const counted: CallOutcome[] = []
    const result = await publishing(node([{ verdict }]).handle, undefined, { counted })
    expect(result).toEqual({ text: JSON.stringify({ verdict }), card: REFUSED_CARD, isError: false, declined: true })
    expect(counted).toEqual(['ok', 'ok', 'declined'])
  })

  it('reads the check Auto sent back to the agent as the mode\'s, not the person\'s', async () => {
    const counted: CallOutcome[] = []
    const result = await publishing(node([{ verdict: 'ask-agent', kinds: ['secret'] }]).handle, undefined, { mode: 'auto', counted })
    expect(result).toEqual({ text: expect.any(String), card: CHECK_SENT_BACK_CARD, isError: true, declined: false })
    expect(counted).toEqual(['ok', 'ok', 'denied'])
  })

  it('says nothing was published for a verdict that did not publish', async () => {
    const result = await publishing(node([{ verdict: 'unscanned', reason: 'not-kept' }]).handle)
    expect(result.isError).toBe(true)
    expect(result.text).toContain('Nothing was published.')
    expect(result.text).toContain('not-kept')
  })

  it('stops at a refused piece: nothing more is sent, and the refusal is the person\'s', async () => {
    const swarm = node([DONE], { fn: 'uploadChunk', error: refusedWith('denied') })
    const result = await publishing(swarm.handle)
    expect(swarm.calls.map((call) => call.fn)).toEqual(['uploadBegin', 'uploadChunk'])
    expect(result.declined).toBe(true)
    expect(result.card).toContain(REFUSED_CARD)
  })

  it('hands the model the sentence of a failure, cut short and on one line, and keeps it off the card', async () => {
    const words = `Swarm: Start your node.\n${'y'.repeat(900)}`
    const result = await publishing(node([DONE], { fn: 'upload', error: Object.assign(new Error(words), { code: 'unavailable' }) }).handle)
    expect(result.text).toContain('Nothing was published.')
    expect(result.text).toContain('The message that came with it: "Swarm: Start your node. y')
    expect(result.text.length).toBeLessThan(MAX_SAID_CHARS + 300)
    expect(result.card).not.toContain('Start your node')
  })

  it('does not say nothing was published when the upload may have left', async () => {
    const result = await publishing(node([DONE], { fn: 'upload', error: refusedWith('timeout') }).handle)
    expect(result.text).toContain('may have gone out')
    expect(result.text).not.toContain('Nothing was published')
  })

  it('does not say nothing was published when the status of a running upload is refused', async () => {
    const result = await publishing(node([{ verdict: 'uploading' }], { fn: 'uploadStatus', error: refusedWith('denied') }).handle)
    expect(result.text).toContain('may have gone out')
  })

  it('sends nothing when the archive is larger than the code takes', async () => {
    const swarm = node()
    const result = await publishing(swarm.handle, undefined, { limits: { carBytes: 1000 } })
    expect(swarm.calls).toEqual([])
    expect(result.isError).toBe(true)
  })

  it('is no tool without all four upload functions', async () => {
    const { handle } = recordingHandle(['uploadBegin', 'uploadChunk', 'upload'])
    expect(publishFolderTool(handle, MODULE as NonNullable<typeof MODULE>, { files: await workspace(), counted: () => {} })).toBeNull()
  })

  it('asks as the calls it makes ask', async () => {
    const tool = publishFolderTool(node().handle, MODULE as NonNullable<typeof MODULE>, { files: await workspace(), counted: () => {} })
    expect(tool === null ? undefined : publishFolderAsks(tool)).toMatchObject({ floor: 'gate', effect: 'network' })
  })

  it('takes the place of the four upload functions as tools, and keeps the others', async () => {
    const handle = node().handle
    const all = { ...handle, ...recordingHandle(['get', 'batches']).handle, ...Object.fromEntries(UPLOAD_FUNCTIONS.map((fn) => [fn, (handle as unknown as Record<string, unknown>)[fn]])), code: 'SWARM_0_4' } as unknown as CodeHandle
    const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
    const made = await createCodeAccess({ use: async () => [all] }, counter, ['SWARM_0_4'], await workspace()).tools()
    const names = made.tools.map((tool) => tool.name)
    expect(names).toEqual(expect.arrayContaining(['SWARM_0_4__get', PUBLISH_FOLDER_TOOL]))
    for (const fn of UPLOAD_FUNCTIONS) expect(names).not.toContain(`SWARM_0_4__${fn}`)
    expect(NO_CODE_COUNTS.calls['SWARM_0_4']).toBeDefined()
  })
})
