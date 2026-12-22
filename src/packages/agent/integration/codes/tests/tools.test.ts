import { runToolCall } from '@earendil-works/pi-agent-core'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { describe, expect, it } from 'vitest'
import { AGENT_MODES } from '../../../../../contracts/index.js'
import type { AgentMode } from '../../../../../contracts/index.js'
import type { StandardModule } from '../../../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../../../standards/official/index.js'
import { toolWords } from '../../modes.js'
import { MAX_TOOL_DESCRIPTION_CHARS } from '../../request.js'
import { DECLINES } from '../declines.js'
import { toolNameOf } from '../names.js'
import { CHECK_SENT_BACK_CARD, PLAN_MODE_REFUSAL, REFUSED_CARD, cardOf, declinedOf } from '../results.js'
import type { CallOutcome } from '../results.js'
import { toolsOfCode } from '../tools.js'
import { FIXTURE_CODE, fixtureModule, recordingHandle, refusedWith } from './fixture.js'

const textOf = (result: { readonly content: ReadonlyArray<{ readonly type: string, readonly text?: string }> }): string => result.content.map((part) => part.text ?? '').join('')

function begin (names: readonly string[], answer?: Parameters<typeof recordingHandle>[1], module: StandardModule = fixtureModule, mode?: () => Promise<AgentMode>) {
  const handle = recordingHandle(names, answer)
  const counted: Array<[string, CallOutcome]> = []
  const made = toolsOfCode(handle.handle, module, { counted: (code, outcome) => { counted.push([code, outcome]) }, ...(mode === undefined ? {} : { mode }) })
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

  it('marks a rejection that says the person refused as their no, and a withdrawn grant or a stop as neither', async () => {
    const denied = begin(['find'], () => refusedWith('denied'))
    await denied.tool('find').execute('c1', { title: 'a' }).then((result) => { expect(declinedOf(result.details)).toBe(true) })
    for (const code of ['revoked', 'closed', 'unavailable']) {
      const other = begin(['find'], () => refusedWith(code))
      await other.tool('find').execute('c1', { title: 'a' }).then((result) => { expect(declinedOf(result.details), code).toBe(false) })
    }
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

/** An argument list that fits each function the table names, so a call reaches the handle. */
const SAMPLE_ARGS: Readonly<Record<string, Record<string, unknown>>> = {
  'IPFS_0_2 provide': { cid: 'bafy' },
  'IPFS_0_2 namePublish': { label: 'site', cid: 'bafy' },
  'SWARM_0_4 upload': { uploadId: 'u1' },
  'SWARM_0_4 uploadStatus': { uploadId: 'u1' },
  'NAMES_0_2 setRecord': { name: 'site.eth', recordType: 'contenthash', value: 'ipfs://bafy' }
}

describe('a call whose answer is the person\'s no', () => {
  const moduleOf = (code: string): StandardModule => {
    const found = OFFICIAL_MODULES.find((module) => module.code === code)
    if (found === undefined) throw new Error(`no module ${code}`)
    return found
  }
  const run = (code: string, fn: string, answer: unknown) => begin([fn], () => answer, moduleOf(code))

  it('has arguments in this test for every function the table names', () => {
    for (const entry of DECLINES) expect(SAMPLE_ARGS[`${entry.code} ${entry.fn}`], `${entry.code} ${entry.fn}`).toBeDefined()
  })

  for (const entry of DECLINES) {
    it(`${entry.code} ${entry.fn} answering ${entry.field} ${entry.value} is declined, shown as refused, and told to the model as the provider answered`, async () => {
      const answer = { [entry.field]: entry.value, paths: ['a.txt'] }
      const call = run(entry.code, entry.fn, answer)
      const result = await call.viaLoop(entry.fn, SAMPLE_ARGS[`${entry.code} ${entry.fn}`] ?? {})
      expect(call.counted).toEqual([[entry.code, 'declined']])
      expect(result).toEqual({ text: JSON.stringify(answer), isError: false, card: REFUSED_CARD })
      const direct = await call.tool(entry.fn).execute('c2', SAMPLE_ARGS[`${entry.code} ${entry.fn}`] ?? {})
      expect(declinedOf(direct.details)).toBe(true)
    })
  }

  const PUBLISHES = DECLINES.filter((entry) => entry.value === 'ask-agent')

  it.each(AGENT_MODES)('shows the check sent back to the agent as the person\'s no in every mode but Auto, where nobody was asked: %s', async (mode) => {
    expect(PUBLISHES.length).toBeGreaterThan(0)
    for (const entry of PUBLISHES) {
      const answer = { [entry.field]: entry.value, kinds: ['secret'] }
      const call = begin([entry.fn], () => answer, moduleOf(entry.code), async () => mode)
      const result = await call.viaLoop(entry.fn, SAMPLE_ARGS[`${entry.code} ${entry.fn}`] ?? {})
      const direct = await call.tool(entry.fn).execute('c2', SAMPLE_ARGS[`${entry.code} ${entry.fn}`] ?? {})
      // The model reads what the provider answered, word for word, whatever the mode.
      expect(result.text, `${entry.code} ${entry.fn}`).toBe(JSON.stringify(answer))
      if (mode === 'auto') {
        expect(call.counted, `${entry.code} ${entry.fn}`).toEqual([[entry.code, 'denied'], [entry.code, 'denied']])
        expect(result.card).toBe(CHECK_SENT_BACK_CARD)
        expect(declinedOf(direct.details)).toBe(false)
      } else {
        expect(call.counted, `${entry.code} ${entry.fn}`).toEqual([[entry.code, 'declined'], [entry.code, 'declined']])
        expect(result.card).toBe(REFUSED_CARD)
        expect(declinedOf(direct.details)).toBe(true)
      }
    }
  })

  it('keeps every other no the person\'s own in Auto, and reads a mode that cannot be read as the person\'s', async () => {
    for (const entry of DECLINES.filter((each) => each.value !== 'ask-agent')) {
      const call = begin([entry.fn], () => ({ [entry.field]: entry.value }), moduleOf(entry.code), async () => 'auto')
      expect((await call.viaLoop(entry.fn, SAMPLE_ARGS[`${entry.code} ${entry.fn}`] ?? {})).card, `${entry.code} ${entry.fn} ${entry.value}`).toBe(REFUSED_CARD)
      expect(call.counted).toEqual([[entry.code, 'declined']])
    }
    for (const entry of PUBLISHES) {
      const unreadable = begin([entry.fn], () => ({ [entry.field]: entry.value }), moduleOf(entry.code), async () => { throw new Error('gone') })
      expect((await unreadable.viaLoop(entry.fn, SAMPLE_ARGS[`${entry.code} ${entry.fn}`] ?? {})).card).toBe(REFUSED_CARD)
      const plain = run(entry.code, entry.fn, { [entry.field]: entry.value })
      expect((await plain.viaLoop(entry.fn, SAMPLE_ARGS[`${entry.code} ${entry.fn}`] ?? {})).card).toBe(REFUSED_CARD)
    }
  })

  it('is ok when the answer only resembles one: the verdict went ahead, or another field or function holds the word', async () => {
    const resembling: Array<[string, string, unknown]> = [
      ['IPFS_0_2', 'provide', { verdict: 'ok', blocks: 1, bytes: 2 }],
      ['IPFS_0_2', 'provide', { verdict: 'unscanned', reason: 'not-kept' }],
      ['IPFS_0_2', 'provide', { verdict: 'ok', reason: 'declined' }],
      ['SWARM_0_4', 'upload', { verdict: 'uploading', state: 'sending' }],
      ['NAMES_0_2', 'setRecord', { status: 'sent' }],
      ['NAMES_0_2', 'setRecord', { status: 'failed', verdict: 'declined' }]
    ]
    for (const [code, fn, answer] of resembling) {
      const call = run(code, fn, answer)
      const result = await call.viaLoop(fn, SAMPLE_ARGS[`${code} ${fn}`] ?? {})
      expect(call.counted, JSON.stringify(answer)).toEqual([[code, 'ok']])
      expect(result.card, JSON.stringify(answer)).toBe('')
    }
  })

  it('is ok for the same word in a function of another code', async () => {
    const call = begin(['find'], () => ({ verdict: 'declined', text: 'x' }))
    const result = await call.viaLoop('find', { title: 'a' })
    expect(call.counted).toEqual([[FIXTURE_CODE, 'ok']])
    expect(result.card).toBe('')
  })
})

describe('the tools of a code, and the mode the agent is in', () => {
  it('say what a call asks in Manual, the browser\'s default, and name what a call of each tool that asks asks, for the mode to word', () => {
    const { tool, asks } = begin(['find', 'amount', 'keep'])
    expect([...asks.keys()]).toEqual(['NOTES_0_1__keep'])
    const kept = asks.get('NOTES_0_1__keep')
    expect(kept).toMatchObject({ floor: 'gate', effect: 'local' })
    expect(tool('keep').description).toBe(toolWords('manual', kept as NonNullable<typeof kept>))
    expect(tool('find').description).not.toContain('confirms')
  })

  it('leave a tool whose calls ask nothing out of the table, whatever the mode', () => {
    const { asks } = begin(['find', 'amount'])
    expect(asks.size).toBe(0)
  })

  it('keep the description of every official code under the bound with the line of every mode, so no mode cuts a line', () => {
    for (const module of OFFICIAL_MODULES) {
      const { asks } = begin([...Object.keys(module.functions)], undefined, module)
      for (const [name, asked] of asks) {
        for (const mode of AGENT_MODES) {
          const words = toolWords(mode, asked)
          expect(words.length, `${name} ${mode}`).toBeLessThanOrEqual(MAX_TOOL_DESCRIPTION_CHARS)
          expect(words.startsWith(asked.base), `${name} ${mode}`).toBe(true)
        }
      }
    }
  })

  it.each(AGENT_MODES)('tell a refusal of a call that asks as the mode\'s when the mode refuses it, and as the person\'s no when it does not: %s', async (mode) => {
    const run = begin(['keep'], () => refusedWith('denied'), fixtureModule, async () => mode)
    const result = await run.viaLoop('keep', { title: 'a', body: 'AQID' })
    expect(result.isError).toBe(true)
    if (mode === 'plan') {
      expect(result.text).toBe(PLAN_MODE_REFUSAL.words)
      expect(result.text).toContain('Plan mode')
      expect(result.card).toBe('refused: Plan mode')
      expect(run.counted).toEqual([[FIXTURE_CODE, 'denied']])
      await run.tool('keep').execute('c2', { title: 'a', body: 'AQID' }).then((made) => { expect(declinedOf(made.details)).toBe(false) })
    } else {
      expect(result.text).toContain('the person did not allow it')
      expect(result.card).toBe(REFUSED_CARD)
      await run.tool('keep').execute('c2', { title: 'a', body: 'AQID' }).then((made) => { expect(declinedOf(made.details)).toBe(true) })
    }
  })

  it('never tells the mode\'s refusal for a call that asks nothing, or for a rejection that is not a denial, or when the mode cannot be read', async () => {
    const free = begin(['find'], () => refusedWith('denied'), fixtureModule, async () => 'plan')
    expect((await free.viaLoop('find', { title: 'a' })).card).toBe(REFUSED_CARD)
    const other = begin(['keep'], () => refusedWith('timeout'), fixtureModule, async () => 'plan')
    expect((await other.viaLoop('keep', { title: 'a', body: 'AQID' })).card).toBe('failed: took too long')
    const unreadable = begin(['keep'], () => refusedWith('denied'), fixtureModule, async () => { throw new Error('gone') })
    expect((await unreadable.viaLoop('keep', { title: 'a', body: 'AQID' })).card).toBe(REFUSED_CARD)
    const plain = begin(['keep'], () => refusedWith('denied'))
    expect((await plain.viaLoop('keep', { title: 'a', body: 'AQID' })).card).toBe(REFUSED_CARD)
  })
})
