// The names the Cryptos declare are the loader's to read, the requests that ask are named, and no door is driven past the browser's bound of steps.
import { describe, expect, it } from 'vitest'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import { BTC_CRYPTO_DECLARATION, ETH_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION } from '../integration/declaration.js'
import { BITCOIN_DOOR, ETHEREUM_DOOR, NOSTR_DOOR, WEBLN_DOOR } from '../integration/doors.js'
import { createBtcPage } from '../btc/page/index.js'
import { createEthPage } from '../eth/page/ethereum.js'
import { createNostrPage } from '../nostr/page/nostr.js'
import { MAX_STEPS, createDoorDriver } from './page-driver.js'

describe('the doors the wallet declares', () => {
  it('are the four names pages know, each on the Crypto that answers it', () => {
    expect(ETH_CRYPTO_DECLARATION.page).toEqual([ETHEREUM_DOOR])
    expect(BTC_CRYPTO_DECLARATION.page).toEqual([BITCOIN_DOOR, WEBLN_DOOR])
    expect(NOSTR_CRYPTO_DECLARATION.page).toEqual([NOSTR_DOOR])
    expect([ETHEREUM_DOOR, BITCOIN_DOOR, WEBLN_DOOR, NOSTR_DOOR].map((door) => door.name)).toEqual(['ethereum', 'OrivonProviders.BitcoinProvider', 'webln', 'nostr'])
  })

  it('asks the person for the requests that connect or sign, and for no read', () => {
    expect(ETHEREUM_DOOR.asks).toEqual(['eth_requestAccounts', 'wallet_requestPermissions'])
    expect(BITCOIN_DOOR.asks).toEqual(['getAddresses', 'getAccounts', 'wallet_connect'])
    expect(NOSTR_DOOR.asks).toEqual(['getPublicKey', 'signEvent', 'nip44.encrypt', 'nip44.decrypt'])
  })
})

describe('what a door answers when it is not asked in its own words', () => {
  const context = { depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: async () => null } as never

  it.each([['eth', createEthPage(), 'ETH_0_1', 'ethereum'], ['btc', createBtcPage(), 'BTC_0_1', 'webln'], ['nostr', createNostrPage(), 'NOSTR_0_1', 'nostr']] as const)('%s fails a step for another coin, another door, or an event it cannot read', async (_name, page, coin, door) => {
    for (const [asked, name, event, state] of [['OTHER_0_1', door, '{}', null], [coin, 'other', '{}', null], [coin, door, 'not json', null], [coin, door, '{"kind":"done"}', 'not json'], [coin, door, '{"kind":"request"}', null]] as const) {
      expect(await page(context, asked, name, event, state), `${asked} ${name} ${event}`).toMatchObject({ do: 'fail' })
    }
  })
})

describe('the bound on a request\'s steps', () => {
  it('ends a door that never answers after 64 calls, as the browser does', async () => {
    const tools = { abandoned: new AbortController().signal, caller: { stillOn: () => true, id: 'tab' }, holds: () => true, call: async () => 0 } as unknown as CompatTools
    const looping = createDoorDriver({ page: async (_context, _coin, _door, _event, state) => ({ do: 'call', target: JSON.stringify({ code: 'ETH_0_1', fn: 'chainId', args: '[]' }), state: typeof state === 'string' ? state : '' }), coin: 'ETH_0_1', door: ETHEREUM_DOOR, rows: [['ETH_0_1', 'addresses']] })
    const driven = await looping.drive('https://dapp.example', { method: 'eth_blockNumber' }, tools)
    expect(driven.calls).toBe(MAX_STEPS)
    expect(driven.reply.ok).toBe(false)
  })
})
