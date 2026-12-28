// The client against answers recorded from Ethereum mainnet: one contract in each resolve mode and the calls a page of each makes.

import { describe, expect, it } from 'vitest'
import { createWeb3Client } from '../client.js'
import { fakeNames } from './chain.test-helpers.js'
import { headerPairs, open } from './client.test-helpers.js'
import { MAINNET_BLOCK, MANUAL_SITE, RESOURCE_SITE, TILES, TOKEN, recordedChain } from './mainnet.test-helpers.js'
import { text } from './synthetic.test-helpers.js'

function recorded () {
  const chain = recordedChain()
  return { chain, client: createWeb3Client({ chain, names: fakeNames({}) }) }
}

describe('what real contracts answered', () => {
  it('serves a 404 from a resource-request contract, which names its mode and its block', async () => {
    const { client } = recorded()
    const mounted = await client.mount(RESOURCE_SITE)
    expect(mounted.identity).toBe(`eip155:1:${RESOURCE_SITE.toLowerCase()}@${MAINNET_BLOCK}`)
    const read = await client.read(await open(client, RESOURCE_SITE), '/xxxxx', '', 0, 1000)
    expect(read).toMatchObject({ status: 404, size: 0, end: true })
  })

  it('serves a page of a manual-mode contract as a page', async () => {
    const { client } = recorded()
    const read = await client.read(await open(client, MANUAL_SITE), '/lalala', '', 0, 1000)
    expect(read.status).toBe(200)
    expect(text(read.bytes)).toBe('404')
    expect(headerPairs(read.headers)).toEqual([['content-type', 'text/html']])
  })

  it('shows a token balance as JSON, the mode of a contract that reverts being auto', async () => {
    const { client } = recorded()
    const read = await client.read(await open(client, TOKEN), '/balanceOf/0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', 'returns=(uint256)', 0, 1000)
    expect(text(read.bytes)).toBe('["0x256063c"]')
    expect(headerPairs(read.headers)).toEqual([['content-type', 'application/json']])
  })

  it('shows two numbers of a contract that answers nothing to its mode, as auto does', async () => {
    const { client } = recorded()
    const read = await client.read(await open(client, TILES), '/levelAndTile/2/50', 'returns=(uint256,uint256)', 0, 1000)
    expect(text(read.bytes)).toBe('["0x1","0x24"]')
  })

  it('asks only the recorded calls, so a page reads the same on any machine', async () => {
    const { client, chain } = recorded()
    await client.read(await open(client, MANUAL_SITE), '/lalala', '', 0, 1000)
    expect(chain.asked).toEqual([`${MANUAL_SITE.toLowerCase()}:dd473fae`, `${MANUAL_SITE.toLowerCase()}:2f6c616c616c61`])
  })
})
