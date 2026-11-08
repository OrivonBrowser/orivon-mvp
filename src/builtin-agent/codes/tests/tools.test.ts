import { runToolCall } from '@earendil-works/pi-agent-core'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { MAX_TOOL_DESCRIPTION_CHARS } from '../../request.js'
import { toolNameOf } from '../names.js'
import { cardOf } from '../results.js'
import type { CallOutcome } from '../results.js'
import { toolsOfCode } from '../tools.js'
import { FIXTURE_CODE, fixtureModule, recordingHandle, refusedWith } from './fixture.js'

const textOf = (result: { readonly content: ReadonlyArray<{ readonly type: string, readonly text?: string }> }): string => result.content.map((part) => part.text ?? '').join('')

function begin (names: readonly string[], answer?: Parameters<typeof recordingHandle>[1], module: StandardModule = fixtureModule) {
  const handle = recordingHandle(names, answer)
  const counted: Array<[string, CallOutcome]> = []
  const made = toolsOfCode(handle.handle, module, { counted: (code, outcome) => { counted.push([code, outcome]) } })
  const tool = (fn: string): AgentTool<any> => {
    const found = made.tools.find((each) => each.name === toolNameOf(module.code, fn))
    if (found === undefined) throw new Error(`no tool for ${fn}`)
    return found
  }
  /** A call as the loop makes it: the arguments prepared, validated against the schema, then executed. */
  const viaLoop = async (fn: string, args: Record<string, unknown>) => {
    const tools = made.tools
    const outcome = await runToolCall({ type: 'toolCall', id: 'c1', name: toolNameOf(module.code, fn) ?? '', arguments: args as never }, { assistantMessage: {} as never, context: { messages: [], tools }, tools } as never)
    return { text: textOf(outcome.result), isError: outcome.isError, card: cardOf(outcome.result.details) }
  }
  return { ...handle, ...made, counted, tool, viaLoop }
}

describe('the tools of a granted code', () => {
  it('are one for each function of the groups the handle holds, and none for a group that was not granted', () => {
    const { tools } = begin(['find', 'amount'])
    expect(tools.map((tool) => tool.name)).toEqual(['NOTES_0_1__find', 'NOTES_0_1__amount'])
  })

  it('leave out a stream, a function of no group, and a name the handle holds that the module does not define', () => {
    const { tools, left } = begin(['find', 'follow', 'odd', 'ghost'])
    expect(tools.map((tool) => tool.name)).toEqual(['NOTES_0_1__find'])
    expect(left).toEqual(['NOTES_0_1.follow', 'NOTES_0_1.odd', 'NOTES_0_1.ghost'])
  })

  it('take their description from the group and the module, and say when the person confirms the call', () => {
    const { tool } = begin(['find', 'keep'])
    expect(tool('find').description).toBe('find of NOTES_0_1: Read notes. Read notes, and keep a note.')
    expect(tool('keep').description).toContain('Keep notes. Read notes, and keep a note.')
    expect(tool('keep').description).toContain('confirms each call')
    expect(tool('keep').description).toContain('plan tool first')
  })

  it('take their parameters from the arguments of the function, bounds and optional ones kept', () => {
    const { tool } = begin(['find'])
    expect(tool('find').parameters).toMatchObject({ required: ['title'], properties: { title: { maxLength: 10 }, limit: { minimum: 1, maximum: 5 } }, additionalProperties: false })
  })

  it('never share a name between two codes that define the same function', () => {
    const other = { ...fixtureModule, code: 'OTHER_0_1' } as StandardModule
    const names = [...begin(['find', 'keep']).tools, ...begin(['find', 'keep'], undefined, other).tools].map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('make a tool for every function of every official code that fits, each in the rule of a model API, under the bounds a request carries', () => {
    for (const module of OFFICIAL_MODULES) {
      const handle = recordingHandle(Object.keys(module.functions))
      const { tools } = toolsOfCode(handle.handle, module, { counted: () => {} })
      for (const tool of tools) {
        expect(tool.name).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
        expect(JSON.stringify(tool.parameters).length).toBeLessThanOrEqual(16_384)
        expect(tool.description.length).toBeLessThanOrEqual(MAX_TOOL_DESCRIPTION_CHARS)
      }
    }
  })

  it('name the functions of the official codes that get no tool, which are the streams', () => {
    const left: string[] = []
    for (const module of OFFICIAL_MODULES) left.push(...toolsOfCode(recordingHandle(Object.keys(module.functions)).handle, module, { counted: () => {} }).left)
    expect(left).toEqual(['LLM_0_1.respond'])
  })
})

describe('a call of a tool of a code', () => {
  it('is checked against the function\'s shape first, and a call that does not fit sends nothing', async () => {
    const run = begin(['find'])
    const direct = await run.tool('find').execute('c1', { title: 'a title longer than ten' })
    expect(direct.isError).toBe(true)
    expect(textOf(direct)).toBe('Nothing was sent. title: not a string of at most 10 characters.')
    expect(cardOf(direct.details)).toBe('not sent: title: not a string of at most 10 characters')
    const outOfRange = await run.tool('find').execute('c2', { title: 'a', limit: 9 })
    expect(textOf(outOfRange)).toBe('Nothing was sent. limit: not a whole number from 1 to 5.')
    const unknown = await run.tool('find').execute('c3', { title: 'a', extra: true })
    expect(textOf(unknown)).toBe('Nothing was sent. extra: not an argument of this function.')
    const missing = await run.tool('find').execute('c4', {})
    expect(textOf(missing)).toContain('Nothing was sent.')
    expect(run.calls).toEqual([])
    expect(run.counted).toEqual([[FIXTURE_CODE, 'invalid'], [FIXTURE_CODE, 'invalid'], [FIXTURE_CODE, 'invalid'], [FIXTURE_CODE, 'invalid']])
  })

  it('is refused in the shape language\'s words when the loop makes it, and nothing is sent', async () => {
    const run = begin(['find', 'amount'])
    const refused = await run.viaLoop('find', { title: 'a', limit: '3' })
    expect(refused).toMatchObject({ isError: true, text: 'Nothing was sent. limit: not a whole number from 1 to 5.' })
    const quantity = await run.viaLoop('amount', { value: '0x01' })
    expect(quantity).toMatchObject({ isError: true, text: 'Nothing was sent. value: not a hexadecimal quantity.' })
    expect(run.calls).toEqual([])
  })

  it('goes through the handle with the arguments in the order the function declares, and gives the result as text', async () => {
    const run = begin(['find'], () => ({ text: 'a note' }))
    const result = await run.viaLoop('find', { limit: 2, title: 'groceries' })
    expect(run.calls).toEqual([{ fn: 'find', args: ['groceries', 2] }])
    expect(result).toEqual({ text: '{"text":"a note"}', isError: false, card: '' })
    expect(run.counted).toEqual([[FIXTURE_CODE, 'ok']])
  })

  it('sends bytes as the bytes that base64 text stands for', async () => {
    const run = begin(['keep'], () => ({ id: 'n1' }))
    await run.viaLoop('keep', { title: 'a', body: 'AQID' })
    expect(run.calls[0]?.args).toEqual(['a', new Uint8Array([1, 2, 3])])
  })

  it('ends in words, with no more than the person said, when the browser refuses it', async () => {
    const run = begin(['find'], () => refusedWith('denied'))
    const result = await run.viaLoop('find', { title: 'a' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('the person did not allow it')
    expect(result.card).toBe('refused: the person did not allow it')
    expect(run.counted).toEqual([[FIXTURE_CODE, 'denied']])
  })

  it('counts a failure other than a refusal as a failure, and says which ending it was', async () => {
    const run = begin(['find'], () => refusedWith('timeout'))
    const result = await run.viaLoop('find', { title: 'a' })
    expect(result).toMatchObject({ isError: true, card: 'failed: took too long' })
    expect(run.counted).toEqual([[FIXTURE_CODE, 'failed']])
  })

  it('is not made when the agent was stopped before it', async () => {
    const run = begin(['find'])
    const stopped = new AbortController()
    stopped.abort()
    const result = await run.tool('find').execute('c1', { title: 'a' }, stopped.signal)
    expect(result.isError).toBe(true)
    expect(run.calls).toEqual([])
  })

  it('shows nothing of what was asked or answered on the card of a call that succeeded', async () => {
    const run = begin(['find'], () => ({ text: 'a secret answer' }))
    const result = await run.viaLoop('find', { title: 'secret' })
    expect(result.card).toBe('')
  })
})
