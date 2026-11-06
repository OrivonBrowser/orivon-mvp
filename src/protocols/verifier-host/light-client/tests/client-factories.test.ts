import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIENT_FACTORIES } from '../client-factories.js'

// The Ethereum package is replaced by a client that answers as the package's WebAssembly does: a decimal balance and a number for a count.
vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const OPTIONS = { executionRpc: 'https://direct-execution.orivon.invalid', consensusRpc: 'https://direct-consensus.orivon.invalid', checkpoint: `0x${'ab'.repeat(32)}` }

function packageClient (answers: Record<string, unknown>): { request: ReturnType<typeof vi.fn>, waitSynced: ReturnType<typeof vi.fn>, destroy: ReturnType<typeof vi.fn> } {
  return {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (!(method in answers)) throw new Error(`unexpected method in test: ${method}`)
      return answers[method]
    }),
    waitSynced: vi.fn(async () => {}),
    destroy: vi.fn(async () => {})
  }
}

beforeEach(() => { vi.mocked(createHeliosProvider).mockReset() })

describe('the Ethereum clients\' factories', () => {
  it.each(['mainnet', 'sepolia', 'hoodi'] as const)('%s: starts the package with its network, and writes a balance and a count as the JSON-RPC writes them', async (network) => {
    const client = packageClient({ eth_getBalance: '2111194468315723844016384', eth_getTransactionCount: 1, eth_blockNumber: '0x1923255', eth_chainId: '0x1' })
    vi.mocked(createHeliosProvider).mockResolvedValue(client as never)
    const helios = await CLIENT_FACTORIES[network]!(OPTIONS)
    expect(createHeliosProvider).toHaveBeenCalledWith({ ...OPTIONS, network, dbType: 'config' }, 'ethereum')

    expect(await helios.request({ method: 'eth_getBalance', params: ['0xabc', 'latest'] })).toBe('0x1bf1014da31770d9bd900')
    expect(await helios.request({ method: 'eth_getTransactionCount', params: ['0xabc', 'latest'] })).toBe('0x1')
    expect(await helios.request({ method: 'eth_blockNumber', params: [] })).toBe('0x1923255')
    expect(await helios.request({ method: 'eth_chainId' })).toBe('0x1')
    expect(client.request).toHaveBeenCalledWith({ method: 'eth_getBalance', params: ['0xabc', 'latest'] })
  })

  it('passes the package\'s failure on as it came, and its sync and shutdown on to it', async () => {
    const client = packageClient({})
    vi.mocked(createHeliosProvider).mockResolvedValue(client as never)
    const helios = await CLIENT_FACTORIES.mainnet!(OPTIONS)
    await expect(helios.request({ method: 'eth_getBalance', params: [] })).rejects.toThrow('unexpected method in test: eth_getBalance')
    await helios.waitSynced()
    await helios.destroy()
    expect(client.waitSynced).toHaveBeenCalledTimes(1)
    expect(client.destroy).toHaveBeenCalledTimes(1)
  })
})
