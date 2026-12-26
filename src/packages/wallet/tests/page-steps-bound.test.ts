// A step the standard could not carry is a failure the page reads: how much a page writes into a request never makes the Crypto that answers it one that broke a rule.
import { describe, expect, it } from 'vitest'
import { checkResult } from '../../../standards/call-shape.js'
import type { FunctionSpec } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { MAX_PAGE_TEXT, PageFailure, runPage } from '../integration/page-steps.js'
import type { Ending, Program, Steps } from '../integration/page-steps.js'

const page = OFFICIAL_MODULES.find((module) => module.code === 'CRYPTO_RULES_0_2')?.functions['page'] as FunctionSpec
const request = JSON.stringify({ kind: 'request', method: 'm', args: [], origin: 'https://a.example', holds: [] })
const refusal = () => ({ code: -1, message: 'refused' })
const answered = async (program: Program) => await runPage(request, null, program, refusal)
const internal = { do: 'fail', error: JSON.stringify({ code: -32603, message: 'Internal error' }) }
const never: Ending = { do: 'answer' }
// Each quote mark is written as two characters in the arguments and as four in the target that holds them.
const quotes = '"'.repeat(Math.ceil(MAX_PAGE_TEXT / 4))

describe('a step of a page\'s request', () => {
  it.each<[string, (steps: Steps) => Promise<Ending>]>([
    ['calls with arguments too long once written into the target', async (steps) => { await steps.call('NOSTR_0_1', 'signEvent', [{ content: quotes }]); return never }],
    ['asks for more rows than the text holds', async (steps) => { await steps.ask([['A_0_1', 'x'.repeat(MAX_PAGE_TEXT)]]); return never }],
    ['takes back more rows than the text holds', async (steps) => { await steps.revoke([['A_0_1', 'x'.repeat(MAX_PAGE_TEXT)]]); return never }],
    ['fails with more than the text holds', async () => { throw new PageFailure({ code: 1, message: 'no', data: 'x'.repeat(MAX_PAGE_TEXT) }) }]
  ])('that %s is an internal error to the page, in the shape of the standard', async (_name, program) => {
    const step = await answered(program)
    expect(step).toEqual(internal)
    expect(checkResult(page, step).ok).toBe(true)
  })

  it('that fits is answered whole', async () => {
    const step = await answered(async (steps) => { await steps.call('NOSTR_0_1', 'signEvent', [{ content: 'x'.repeat(100_000) }]); return never })
    expect(step.do).toBe('call')
    expect(checkResult(page, step).ok).toBe(true)
  })
})
