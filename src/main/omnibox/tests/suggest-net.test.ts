import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ net: {} }))
vi.mock('../../../loader/electron/resolve.js', () => ({ electronResolveHost: async () => [] }))

const { mayReachSuggestAddress } = await import('../suggest-net.js')

const resolveTo = (...addresses: string[]) => async (): Promise<string[]> => addresses

describe('the addresses the main process may send typed text to', () => {
  it('are the ones Orivon ships, without a lookup', async () => {
    const never = async (): Promise<string[]> => { throw new Error('no lookup') }
    expect(await mayReachSuggestAddress('https://duckduckgo.com/ac/?q=x&type=list', never, false, null)).toBe(true)
  })

  it('include a site\'s public address and refuse one that is on this computer or its network', async () => {
    expect(await mayReachSuggestAddress('https://search.example/s?q=x', resolveTo('93.184.216.34'), false, null)).toBe(true)
    expect(await mayReachSuggestAddress('https://search.example/s?q=x', resolveTo('192.168.1.1'), false, null)).toBe(false)
    expect(await mayReachSuggestAddress('https://192.168.1.1/s?q=x', resolveTo('93.184.216.34'), false, null)).toBe(false)
    expect(await mayReachSuggestAddress('https://localhost:8443/?q=x', resolveTo('93.184.216.34'), false, null)).toBe(false)
  })

  it('include the test build\'s own seam', async () => {
    expect(await mayReachSuggestAddress('http://127.0.0.1:9/s?q=x', resolveTo(), false, 'http://127.0.0.1:9/s?q=%s')).toBe(true)
  })
})
