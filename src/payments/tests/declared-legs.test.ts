import { describe, expect, it } from 'vitest'
import { covers, describeDeclaredLeg, readDeclaredLeg, readDeclaredLegs, servesPair } from '../declared-legs.js'

describe('the routes an integration declares', () => {
  it('reads a swap from the coin to a pinned token and says it in the words of the install prompt', () => {
    const read = readDeclaredLeg('swap:ETH>USDC')
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.leg.from).toEqual({ code: 'ETH_0_1', asset: 'ETH' })
    expect(read.leg.to).toEqual({ code: 'ETH_0_1', asset: 'USDC' })
    expect(describeDeclaredLeg(read.leg)).toBe('swap ETH to USDC')
  })

  it('reads a route into or out of Bitcoin, to Ether, and a payment of an invoice', () => {
    expect(readDeclaredLegs(['swap:BTC>ETH', 'swap:ETH>BTC', 'swap:USDC>ETH', 'lightning:BTC>LN', 'lightning:ETH>LN'])).toMatchObject({ ok: true })
    const read = readDeclaredLeg('lightning:BTC>LN')
    if (!read.ok) throw new Error('declared legs did not read')
    expect(read.leg.to).toEqual({ code: 'LN_0_1', asset: 'BTC' })
    expect(describeDeclaredLeg(read.leg)).toBe('pay a Lightning invoice from Bitcoin')
  })

  it('refuses a route that cannot be offered, each for its own reason', () => {
    const why = (text: string): string => { const read = readDeclaredLeg(text); return read.ok ? 'ok' : read.reason }
    expect(why('swap ETH to USDC')).toBe('form')
    expect(why('swap:ETH>')).toBe('form')
    expect(why('transfer:ETH>USDC')).toBe('mechanism')
    expect(why('swap:ETH@sepolia>USDC@sepolia')).toBe('asset')
    expect(why('transfer:ETH@nowhere>ETH@nowhere')).toBe('asset')
    expect(why('lightning:ETH>USDC')).toBe('mechanism')
    expect(why('atomic-swap:BTC>XMR')).toBe('asset')
    expect(why('swap:ETH>LN')).toBe('mechanism')
    expect(why('lightning:BTC>BTC')).toBe('mechanism')
    expect(why('swap:LN>ETH')).toBe('asset')
    expect(why('shield:ETH>ETH')).toBe('mechanism')
    expect(why('swap:BTC>BTC')).toBe('same')
    expect(why('swap:ETH>MYSTERY')).toBe('asset')
    expect(why('swap:USDC>USDC')).toBe('same')
  })

  it('admits a route on a test network for a transfer alone, so a calls leg of an installed row always pays its network fee in the Ether of the mainnet', () => {
    const why = (text: string): string => { const read = readDeclaredLeg(text); return read.ok ? 'ok' : read.reason }
    expect(why('swap:ETH@sepolia>USDC')).toBe('asset')
    expect(why('lightning:ETH@sepolia>LN')).toBe('asset')
    expect(why('transfer:ETH@sepolia>ETH@sepolia')).toBe('ok')
    expect(why('swap:ETH@hoodi>USDC@hoodi')).toBe('asset')
    const read = readDeclaredLeg('swap:USDC>DAI')
    expect(read.ok && read.leg.from.code).toBe('ETH_0_1')
    expect(read.ok && read.leg.from.asset).not.toContain('@')
  })

  it('reads a list, and names the first route that cannot be offered', () => {
    expect(readDeclaredLegs(['swap:ETH>USDC', 'swap:USDC>DAI'])).toMatchObject({ ok: true })
    expect(readDeclaredLegs(['swap:ETH>USDC', 'atomic-swap:BTC>XMR'])).toEqual({ ok: false, text: 'atomic-swap:BTC>XMR', reason: 'asset' })
  })

  it('covers the pair and the mechanism it declared, and no other', () => {
    const read = readDeclaredLegs(['swap:ETH>USDC'])
    if (!read.ok) throw new Error('declared legs did not read')
    const eth = { code: 'ETH_0_1', asset: 'ETH' }
    const usdc = { code: 'ETH_0_1', asset: 'USDC' }
    expect(covers(read.legs, 'swap', eth, usdc)).toBe(true)
    expect(covers(read.legs, 'bridge', eth, usdc)).toBe(false)
    expect(covers(read.legs, 'swap', usdc, eth)).toBe(false)
    expect(servesPair(read.legs, eth, usdc)).toBe(true)
    expect(servesPair(read.legs, usdc, eth)).toBe(false)
  })
})
