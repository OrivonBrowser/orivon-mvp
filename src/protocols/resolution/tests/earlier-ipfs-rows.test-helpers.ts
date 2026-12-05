// The two IPFS rows an earlier build kept in the load order, as the fixtures of the specs that were written for them: plain ids with the modes the one-choice IPFS source gave them
// and the words they had. The rows are the IPFS package's now, declared by its protocol and read from the registry, so a spec that still stands on these ids is one that has not yet been
// ported to the package's declared rows (`src/packages/ipfs/listing.ts` names the rows that took them over).
import type { LoadRow, RowWords } from '../load-order.js'

export const EARLIER_IPFS_ROWS = ['ipfs-node', 'ipfs-gateways'] as const

/** `rows` with the earlier IPFS rows present (after `owner` and after `swarm-node`) and set as the one-choice IPFS source set them: `node` asks the gateways before using them, `gateways` skips the node. */
export function withIpfsSource (rows: readonly LoadRow[], source: 'node' | 'gateways'): LoadRow[] {
  const modes = source === 'node' ? { 'ipfs-node': 'on', 'ipfs-gateways': 'ask' } as const : { 'ipfs-node': 'off', 'ipfs-gateways': 'on' } as const
  const present = EARLIER_IPFS_ROWS.every((id) => rows.some((row) => row.id === id))
  const full: LoadRow[] = present ? [...rows] : [
    ...rows.slice(0, 1), { id: 'ipfs-node', mode: 'on' }, ...rows.slice(1, 2), { id: 'ipfs-gateways', mode: 'ask' }, ...rows.slice(2)
  ]
  return full.map((row) => row.id === 'ipfs-node' || row.id === 'ipfs-gateways' ? { id: row.id, mode: modes[row.id] } : row)
}

/** The words the two earlier rows had, which `ROW_WORDS` held. */
export const EARLIER_IPFS_WORDS: Readonly<Record<typeof EARLIER_IPFS_ROWS[number], Pick<RowWords, 'badge' | 'source' | 'name' | 'note' | 'offer' | 'hint' | 'yes'>>> = {
  'ipfs-node': { badge: 'IPFS', source: "Orivon's IPFS node", name: "IPFS Orivon's IPFS node", note: 'verified', offer: "Load from Orivon's IPFS node once", hint: 'set the "IPFS Orivon\'s IPFS node" row to On in Integrations, under Loading', yes: 'you said yes to loading it this way, for this one load' },
  'ipfs-gateways': { badge: 'IPFS', source: 'Public gateways', name: 'IPFS Public gateways', note: 'verified; gateways see what you read', offer: 'Load through public gateways once', hint: 'set the "IPFS Public gateways" row to On in Integrations, under Loading', yes: 'you loaded this page through public gateways after your node could not serve it' }
}
