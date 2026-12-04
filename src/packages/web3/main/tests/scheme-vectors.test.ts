import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { schemeConformance } from '../../../../main/integrations/scheme-conformance.js'
import { schemeFile } from '../../../../standards/schemes/index.js'
import { runSchemeConformance } from '../../../../standards/schemes/run.js'
import { WEB3_DECLARATION } from '../../integration/declaration.js'
import { createWeb3Row } from '../../integration/row.js'

/** The context of a call that reads nothing: the offline vectors never ask Ethereum, so a use of any code is a failure of the test. */
const offline = (): IntegrationCallContext => ({
  depth: 1,
  deadlineAt: Date.now() + 30_000,
  signal: new AbortController().signal,
  use: (() => { throw new Error('an offline vector asked Ethereum') }) as unknown as IntegrationCallContext['use'],
  progress: () => {},
  prove: () => {}
})

const invokeOver = (row: ReturnType<typeof createWeb3Row>) => async (fn: string, args: readonly unknown[]): Promise<unknown> => {
  const run = (row as unknown as Record<string, (...given: unknown[]) => Promise<unknown>>)[fn]
  if (run === undefined) throw new Error(`no ${fn}`)
  return await run(offline(), ...args)
}

describe('the built-in web3:// page against the scheme file for web3', () => {
  const file = schemeFile('web3')

  it('passes every offline vector of the file, through the runner an installed row is held to, and shows it answers something', async () => {
    expect(file).toBeDefined()
    const report = await runSchemeConformance(file as NonNullable<typeof file>, invokeOver(createWeb3Row()))
    expect(report.failed).toEqual([])
    expect(report.ran).toBeGreaterThanOrEqual(13)
    expect(report.skipped).toBe(1)
    expect(report.answered).toBeGreaterThan(0)
  })

  it('passes them through the hook an install runs, with the declaration it ships', async () => {
    const report = await schemeConformance(WEB3_DECLARATION, 'PROTOCOL_0_1', invokeOver(createWeb3Row()))
    expect(report).toMatchObject({ failed: [], skipped: 1 })
  })

  it('fails a page that spells a name another way, so the vectors are held to something', async () => {
    const row = createWeb3Row()
    const wrong = { ...row, canonical: async () => ({ name: 'wrong', refusal: null }) }
    const report = await runSchemeConformance(file as NonNullable<typeof file>, invokeOver(wrong))
    expect(report.failed.length).toBeGreaterThan(0)
  })
})
