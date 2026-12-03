import { describe, expect, it } from 'vitest'
import { schemeFile } from '../../../../standards/schemes/index.js'
import { runSchemeConformance } from '../../../../standards/schemes/run.js'
import { createWeb3Client } from '../client.js'
import { fakeChain, fakeNames } from './chain.test-helpers.js'
import { protocolInvoke } from './protocol.test-helpers.js'

describe('the web3 scheme file, run against the client', () => {
  const web3 = schemeFile('web3')
  const client = createWeb3Client({ chain: fakeChain(), names: fakeNames({}) })

  it('has a file, with vectors that expect an answer and one that waits for the network', () => {
    expect(web3).toBeDefined()
    expect(web3?.vectors.some((vector) => vector.live === true)).toBe(true)
  })

  it('is passed by the client offline, every vector answered or refused as the file says', async () => {
    const report = await runSchemeConformance(web3 as NonNullable<typeof web3>, protocolInvoke(client))
    expect(report.failed).toEqual([])
    expect(report.passed).toBe(report.ran)
    expect(report.answered).toBeGreaterThan(0)
    expect(report.skipped).toBe(1)
  })

  it('asks the chain and the names nothing while it does', async () => {
    const chain = fakeChain()
    const names = fakeNames({})
    await runSchemeConformance(web3 as NonNullable<typeof web3>, protocolInvoke(createWeb3Client({ chain, names })))
    expect(chain.log).toEqual([])
    expect(names.asked).toEqual([])
  })

  it('fails a client that spells an address as it was written', async () => {
    const lax = { ...client, canonical: (written: string) => ({ name: written, refusal: null }) }
    const report = await runSchemeConformance(web3 as NonNullable<typeof web3>, protocolInvoke(lax))
    expect(report.failed.length).toBeGreaterThan(5)
  })
})
