import { describe, expect, it } from 'vitest'
import { createRowAsker, recordsOfReply } from '../integration-resolver.js'
import type { AskRow } from '../name-chain.js'
import type { NodeCall } from '../node-asker.js'
import type { NameResolverEntry } from '../protocol.js'

// The nodes an installed name resolver's own reads went through are named on every record it answers with, so the page's trust can hold the page to what they are rated at.
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ENTRY: NameResolverEntry = { namespace: '.eth', handle: 'r1', name: 'Fixture names', reaches: false }
const REPLY = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [], provenance: { by: 'x', proven: true, block: 9 } }
const SIGNAL = new AbortController().signal

type Said = Parameters<NonNullable<NodeCall['proof']>>[0]

/** The row of `ENTRY`, asked through an asker whose answer comes with `said` for the call's `proof`. */
function rowSaying (said: Said | undefined): AskRow {
  const ask = async (call: NodeCall): Promise<unknown> => { if (said !== undefined) call.proof?.(said); return REPLY }
  return createRowAsker({ asker: { ask }, tunnel: undefined, allowLoopback: false, budgetMs: () => 45_000, log: () => {} })(ENTRY)
}

async function provenanceOf (row: AskRow): Promise<unknown> {
  const answer = await row('site.eth', SIGNAL, undefined, undefined)
  return answer.kind === 'records' ? answer.records[0]?.provenance : undefined
}

describe('the nodes a resolver\'s records were read through', () => {
  it('are on the provenance of each record, as main named them, beside the resolver\'s own word', async () => {
    expect(await provenanceOf(rowSaying({ proven: false, provedBy: ['na', 'nb'] }))).toEqual({ via: 'integration', provider: 'Fixture names', proven: true, block: 9, provedBy: ['na', 'nb'] })
  })

  it('are none when main named none, and the provenance is as it was', async () => {
    expect(await provenanceOf(rowSaying({ proven: false }))).toEqual({ via: 'integration', provider: 'Fixture names', proven: true, block: 9 })
    expect(await provenanceOf(rowSaying(undefined))).toEqual({ via: 'integration', provider: 'Fixture names', proven: true, block: 9 })
  })

  it('are put on the records a reply is read into when they are given', async () => {
    const [record] = await recordsOfReply(REPLY, ENTRY, false, ['nc'])
    expect(record?.provenance).toEqual({ via: 'integration', provider: 'Fixture names', proven: true, block: 9, provedBy: ['nc'] })
  })
})
