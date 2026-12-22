import { describe, expect, it } from 'vitest'
import type { Message, Tool } from '@earendil-works/pi-ai'
import { AGENT_MODES } from '../../../../contracts/index.js'
import type { AgentMode } from '../../../../contracts/index.js'
import type { StoredTask } from '../bounds.js'
import { toolWords } from '../modes.js'
import type { ModeSource, ToolAsks } from '../modes.js'
import { startTask } from '../task.js'
import { fakeTool, scripted } from './fake-stream.js'
import type { Script } from './fake-stream.js'

const ASKS: ToolAsks = { floor: 'gate', effect: 'local', base: 'The tool IPFS_0_2__add.' }

/** A source that reads the next of `modes` at each request (the last again once they run out), or throws where the entry is the word. */
function source (modes: ReadonlyArray<AgentMode | 'throws'>): { readonly source: ModeSource, readonly reads: () => number } {
  let read = 0
  return {
    reads: () => read,
    source: {
      read: async () => {
        const next = modes[Math.min(read, modes.length - 1)]
        read += 1
        if (next === 'throws' || next === undefined) throw new Error('gone')
        return next
      },
      instructions: (mode) => `instructions in ${mode}`,
      asks: new Map([['IPFS_0_2__add', ASKS]])
    }
  }
}

function begin (scripts: readonly Script[], modes: ModeSource | undefined) {
  const stream = scripted(scripts)
  const records: StoredTask[] = []
  const add = fakeTool('IPFS_0_2__add', 'kept')
  const task = startTask({
    id: 't1', after: 0, history: [], streamFn: stream.fn, tools: [add.tool], now: () => 1000, delta: () => {}, changed: (record) => { records.push(record) },
    ...(modes === undefined ? {} : { modes })
  }, 'keep my note')
  return { task, stream, records, add }
}

const systemOf = (messages: readonly Message[] | undefined): { readonly content: string, readonly tools: readonly Tool[] } => {
  const first = messages?.[0]
  if (first?.role !== 'system') throw new Error('no system message')
  return { content: typeof first.content === 'string' ? first.content : '', tools: first.toolsAdded ?? [] }
}

const CALL: Script = { calls: [{ id: 'c1', name: 'IPFS_0_2__add' }] }
const ANSWER: Script = { text: ['Done.'] }

describe('a task whose agent is told the mode it is in', () => {
  it('reads the mode at the start of each request and says it in that request\'s instructions, so a change between two requests is told in the second', async () => {
    const { source: modes, reads } = source(['plan', 'edits'])
    const run = begin([CALL, ANSWER], modes)
    await run.task.done
    expect(reads()).toBe(2)
    expect(systemOf(run.stream.seen[0]).content).toBe('instructions in plan')
    expect(systemOf(run.stream.seen[1]).content).toBe('instructions in edits')
  })

  it('words the tools that ask by the mode of the request, and leaves the tools, their names and their order, the same', async () => {
    const { source: modes } = source(['plan', 'auto'])
    const run = begin([CALL, ANSWER], modes)
    await run.task.done
    const [first, second] = [systemOf(run.stream.seen[0]), systemOf(run.stream.seen[1])]
    expect(first.tools.map((tool) => tool.name)).toEqual(['IPFS_0_2__add'])
    expect(second.tools.map((tool) => tool.name)).toEqual(['IPFS_0_2__add'])
    expect(first.tools[0]?.description).toBe(toolWords('plan', ASKS))
    expect(second.tools[0]?.description).toBe(toolWords('auto', ASKS))
  })

  it('counts the requests that ran in each mode on the task, and shows them to each record it reports', async () => {
    const { source: modes } = source(['manual', 'plan', 'plan'])
    const run = begin([CALL, CALL, ANSWER], modes)
    const result = await run.task.done
    expect(result.task.modes).toEqual({ manual: 1, plan: 2 })
    expect(run.records.at(-1)?.modes).toEqual({ manual: 1, plan: 2 })
    expect(run.records.every((record) => record.modes !== undefined)).toBe(true)
    expect(run.records.map((record) => Object.values(record.modes ?? {}).reduce((sum, count) => sum + count, 0))).toEqual([...run.records.map((record) => Object.values(record.modes ?? {}).reduce((sum, count) => sum + count, 0))].sort((a, b) => a - b))
  })

  it('counts and keeps nothing but modes and numbers: nothing of what the person asked or the model said is in the record of the mode', async () => {
    const { source: modes } = source(['edits'])
    const run = begin([CALL, ANSWER], modes)
    const result = await run.task.done
    const counts = result.task.modes ?? {}
    expect(Object.keys(counts).every((key) => (AGENT_MODES as readonly string[]).includes(key))).toBe(true)
    expect(Object.values(counts).every((count) => Number.isSafeInteger(count))).toBe(true)
    expect(JSON.stringify(counts)).not.toMatch(/keep my note|Done|kept/)
  })

  it('is told Manual, and counts Manual, for a request whose mode cannot be read', async () => {
    const { source: modes } = source(['throws'])
    const run = begin([ANSWER], modes)
    const result = await run.task.done
    expect(result.task.modes).toEqual({ manual: 1 })
    expect(systemOf(run.stream.seen[0]).content).toBe('instructions in manual')
  })

  it('does not change the transcript the loop keeps: the leading message of a later request is made afresh from the loop\'s own', async () => {
    const { source: modes } = source(['plan', 'manual', 'edits'])
    const run = begin([CALL, CALL, ANSWER], modes)
    await run.task.done
    expect(run.stream.seen.map((messages) => systemOf(messages).content)).toEqual(['instructions in plan', 'instructions in manual', 'instructions in edits'])
    expect(run.stream.seen.map((messages) => systemOf(messages).tools[0]?.description)).toEqual([toolWords('plan', ASKS), toolWords('manual', ASKS), toolWords('edits', ASKS)])
  })
})

describe('a task whose agent is told no mode', () => {
  it('is made of the transcript as it stands and carries no count of modes', async () => {
    const run = begin([CALL, ANSWER], undefined)
    const result = await run.task.done
    expect(result.task.modes).toBeUndefined()
    expect(run.records.every((record) => record.modes === undefined)).toBe(true)
    expect(systemOf(run.stream.seen[0]).tools[0]?.description).toBe('The tool IPFS_0_2__add.')
  })
})
