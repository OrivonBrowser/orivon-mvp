// test:changed reads src/packages/ethfs/ scripts/build/bundles/page-script.ts
import { describe, expect, it } from 'vitest'
import type { CodeHandle, IntegrationCallContext } from '../../../../contracts/index.js'
import { BUILD_TIMEOUT_MS, runWorkerScript } from '../../../tests/worker-realm.js'
import { packet } from '../../packet.js'
import { ETHFS_SCRIPT_PATH } from '../declaration.js'
import { FakeChain } from '../library/tests/chain.test-helpers.js'

const PAGE = new TextEncoder().encode('<!doctype html><p>hello from Ethereum</p>')

describe('the eth:// protocol as a Worker', () => {
  it('provides PROTOCOL_0_1 with no window, and mounts and reads a file from the node of the call', async () => {
    const worker = await runWorkerScript(packet.scripts[ETHFS_SCRIPT_PATH] as string)
    expect([...worker.provided.keys()]).toEqual(['PROTOCOL_0_1'])
    const chain = new FakeChain()
    const pointer = chain.addText('page', PAGE)
    const reads = { blockNumber: async () => 1, getCode: async (address: unknown) => chain.codes.get(String(address).toLowerCase()) ?? new Uint8Array() }
    const use = (async (): Promise<CodeHandle> => Object.fromEntries(Object.entries(reads).map(([name, read]) => [name, async (...args: unknown[]) => ({ value: await read(args[0]), proven: true })])) as unknown as CodeHandle) as unknown as IntegrationCallContext['use']
    const mounted = await worker.call('PROTOCOL_0_1', 'mount', use, 'eth', pointer, 'p') as { mountId: string, problem: string | null }
    expect(mounted.problem).toBeNull()
    const read = await worker.call('PROTOCOL_0_1', 'read', use, mounted.mountId, '/', '', 0, 1_000_000) as { status: number, bytes: Uint8Array }
    expect(read.status).toBe(200)
    expect(new TextDecoder().decode(read.bytes)).toContain('hello from Ethereum')
  }, BUILD_TIMEOUT_MS)
})
