// From a contenthash to a root CID, one hop at a time, recording each hop as
// evidence. A signed IPNS record is a verified hop; a DNSLink is not.

import type { CID } from 'multiformats/cid'
import { ResolutionError } from '../resolution/records.js'
import type { ContentPointer, PointerStep } from '../resolution/records.js'
import { resolveDnslink } from './dnslink.js'
import type { ResolveTxt } from './dnslink.js'
import type { VerifiedIpnsRecord } from './ipns.js'
import { parseContentPath } from './names.js'
import type { PathTarget } from './names.js'
import type { Refusal } from '../resolution/providers.js'

/**
 * The hop a followed IPNS key adds to a chain: its signed record, its signature and validity checked, and never older than the highest sequence seen for its key. Only this gatherer makes
 * it and only the IPFS package reads it, from the `records` of a mounted site: the chain a mount reports to the host holds the contenthash and DNSLink hops alone.
 */
export interface IpnsRecordStep {
  readonly step: 'ipns-record'
  readonly key: string
  readonly sequence: bigint
  readonly target: string
}

/** A hop after the contenthash of a chain this gatherer followed. */
export type FollowedStep = IpnsRecordStep | Extract<PointerStep, { step: 'dnslink' }>

export interface PointerResolvers {
  readonly ipns: (key: string, signal: AbortSignal, onRefusal: (refusal: Refusal) => void) => Promise<VerifiedIpnsRecord>
  readonly resolveTxt: ResolveTxt
  readonly maxHops: number
}

function targetOf (pointer: ContentPointer): PathTarget | undefined {
  switch (pointer.kind) {
    case 'ipfs': return parseContentPath(`/ipfs/${pointer.cid}`)
    case 'ipns-key': return parseContentPath(`/ipns/${pointer.key}`)
    case 'dnslink': return parseContentPath(`/ipns/${pointer.domain}`)
    case 'url':
    case 'arweave':
    case 'magnet':
    case 'ethfs':
    case 'ddoc-root':
    case 'link':
    case 'unsupported': return undefined
  }
}

function next (value: string, from: string): PathTarget {
  const target = parseContentPath(value)
  if (target === undefined) throw new ResolutionError('unsupported', `${from} points at ${value}, which this build cannot load`)
  return target
}

/** Throws a ResolutionError. `steps` holds only the hops after the contenthash itself. */
export async function followPointer (pointer: ContentPointer, resolvers: PointerResolvers, signal: AbortSignal, onRefusal: (refusal: Refusal) => void): Promise<{ root: CID, steps: FollowedStep[] }> {
  let target = targetOf(pointer)
  if (target === undefined) throw new ResolutionError('unsupported', pointer.kind === 'unsupported' ? `${pointer.protocol} content is not supported` : pointer.kind === 'ipfs' || pointer.kind === 'ipns-key' || pointer.kind === 'dnslink' ? 'malformed contenthash' : `a record of kind ${pointer.kind} is not IPFS content`)
  const steps: FollowedStep[] = []
  // The DNSLink value a name's resolver already read and chose: followed as the first hop, with no second lookup.
  let named = pointer.kind === 'dnslink' ? pointer.target : undefined
  for (let hops = 0; ; hops++) {
    if (target.kind === 'ipfs') return { root: target.cid, steps }
    if (hops >= resolvers.maxHops) throw new ResolutionError('unverifiable', `more than ${String(resolvers.maxHops)} IPNS or DNSLink hops`)
    if (target.kind === 'ipns-key') {
      const record = await resolvers.ipns(target.key, signal, onRefusal)
      steps.push({ step: 'ipns-record', key: record.key, sequence: record.sequence, target: record.value })
      target = next(record.value, `IPNS name ${record.key}`)
    } else {
      const value = named ?? await resolveDnslink(target.domain, resolvers.resolveTxt, signal)
      named = undefined
      steps.push({ step: 'dnslink', domain: target.domain, target: value })
      target = next(value, `the DNSLink of ${target.domain}`)
    }
  }
}
