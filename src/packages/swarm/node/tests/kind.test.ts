import { describe, expect, it } from 'vitest'
import type { ChainAnswer } from '../../../../protocols/local-node/protocol.js'
import { NODE_CHAIN_IMPORT } from '@orivon/shim/wasi-p2/jco-output.js'
import { SWARM_NODE } from '../kind.js'

describe('the Swarm node\'s kind', () => {
  it('gives the component one import beyond WASI, the chain, answered through what the host can ask of the browser', async () => {
    const asked: Array<{ fn: string, args: readonly unknown[] }> = []
    const chain: ChainAnswer = async (fn, args) => { asked.push({ fn, args }); return { ok: true, value: 100 } }
    const imports = SWARM_NODE.imports?.({ chain })
    expect(Object.keys(imports ?? {})).toEqual([NODE_CHAIN_IMPORT])
    const request = imports?.[NODE_CHAIN_IMPORT]?.['request'] as (body: string) => Promise<string>
    expect(JSON.parse(await request('{"jsonrpc":"2.0","id":3,"method":"eth_blockNumber","params":[]}'))).toEqual({ jsonrpc: '2.0', id: 3, result: '0x64' })
    expect(asked).toEqual([{ fn: 'blockNumber', args: [] }])
  })

})
