import type { ContentPointer } from '../../protocols/resolution/records.js'
import type { RecordPointer } from '../record-reading.js'

/** What the old reader gave, in the shape the codec gives it. */
export function shaped (old: ContentPointer): RecordPointer {
  switch (old.kind) {
    case 'ipfs': return { kind: 'content', type: 'ipfs', identity: `cid:${old.cid}` }
    case 'swarm': return { kind: 'content', type: 'bzz', identity: `cid:${old.cid}` }
    case 'ipns-key': return { kind: 'key', type: 'ipfs', key: old.key }
    case 'dnslink': return { kind: 'dnslink', type: 'ipfs', domain: old.domain, ...(old.target === undefined ? {} : { target: old.target }) }
    case 'arweave': return { kind: 'content', type: 'arw', identity: `arw:${old.id}` }
    case 'magnet': return { kind: 'content', type: 'magnet', identity: old.version === 2 ? `btmh:1220${old.infohash}` : `btih:${old.infohash}` }
    case 'ethfs': return { kind: 'content', type: 'ethfs', identity: `ethfs:${old.pointer.slice(2)}` }
    case 'url': case 'web3': case 'ddoc-root': case 'link': case 'unsupported': return old
  }
}
