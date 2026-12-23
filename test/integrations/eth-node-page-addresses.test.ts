import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NODE_ADDRESSES } from '../apps/integrations/node-pages/eth-site.mjs'
import { WORKER_NODE_ADDRESSES } from '../apps/integrations/worker-nodes/site.mjs'

// The Ethereum node page of test/apps/integrations/node-pages/eth/ switches on an address to decide what a call does, and the specs ask for
// each address by the names of eth-site.mjs, or of worker-nodes/site.mjs where the same script runs as a Worker. The files keep the addresses apart: an address named twice makes the first case win, so the
// second name does what the first does and a spec of it proves nothing.
const PAGE = readFileSync(new URL('../apps/integrations/node-pages/eth/node.js', import.meta.url), 'utf8')
const declared = [...PAGE.matchAll(/^const ([A-Z_]+) = '(0x[0-9a-f]{40})'/gm)].map(([, name, address]) => ({ name: name ?? '', address: address ?? '' }))

describe('the addresses of the Ethereum node page fixture', () => {
  it('gives each address one name in the page', () => {
    expect(declared.length).toBeGreaterThan(10)
    const names = new Map<string, string[]>()
    for (const { name, address } of declared) names.set(address, [...(names.get(address) ?? []), name])
    expect([...names.values()].filter((each) => each.length > 1)).toEqual([])
  })

  it('lists for the specs the addresses the page declares, and no other', () => {
    expect([...Object.values(NODE_ADDRESSES), ...Object.values(WORKER_NODE_ADDRESSES)].sort()).toEqual(declared.map((each) => each.address).sort())
  })
})
