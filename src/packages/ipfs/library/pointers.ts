// From a contenthash to a root CID, one hop at a time, recording each hop as
// evidence. A signed IPNS record is a verified hop; a DNSLink is not.

import type { CID } from 'multiformats/cid'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { ContentPointer, PointerStep } from '../../../protocols/resolution/records.js'
import { resolveDnslink } from '../../../protocols/resolution/dnslink.js'
import type { ResolveTxt } from '../../../protocols/resolution/dnslink.js'
import type { VerifiedIpnsRecord } from './ipns.js'
import { parseContentPath } from './names.js'
import type { PathTarget } from './names.js'
import type { Refusal } from '../../../protocols/resolution/providers.js'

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

/** The record type whose pointers this follower reads, and the form of the identity of its content. */
const TYPE = 'ipfs'
const CID_FORM = 'cid:'

/** The pointer for content named by the CID `cid`, as its record type spells it. */
export const ipfsContentPointer = (cid: string): ContentPointer => ({ kind: 'content', type: TYPE, identity: `${CID_FORM}${cid}` })

/** The CID a pointer names as content, or undefined for any other pointer: another type's content, a key, a DNS name. */
export function ipfsCidOf (pointer: ContentPointer): string | undefined {
  return pointer.kind === 'content' && pointer.type === TYPE && pointer.identity.startsWith(CID_FORM) ? pointer.identity.slice(CID_FORM.length) : undefined
}

/** The pointer a parsed address or path names: content by its CID, a key, or a DNS name. */
export function pointerOfTarget (target: PathTarget): ContentPointer {
  switch (target.kind) {
    case 'ipfs': return ipfsContentPointer(target.cid.toString())
    case 'ipns-key': return { kind: 'key', type: TYPE, key: target.key }
    case 'dnslink': return { kind: 'dnslink', type: TYPE, domain: target.domain }
  }
}

/** Whether this follower reads `pointer`: content, a key or a DNS name of its record type. */
export function followable (pointer: ContentPointer): boolean {
  return (pointer.kind === 'content' || pointer.kind === 'key' || pointer.kind === 'dnslink') && pointer.type === TYPE
}

function targetOf (pointer: ContentPointer): PathTarget | undefined {
  if (pointer.kind === 'content') return pointer.type === TYPE && pointer.identity.startsWith(CID_FORM) ? parseContentPath(`/ipfs/${pointer.identity.slice(CID_FORM.length)}`) : undefined
  if (pointer.kind === 'key') return pointer.type === TYPE ? parseContentPath(`/ipns/${pointer.key}`) : undefined
  return pointer.kind === 'dnslink' && pointer.type === TYPE ? parseContentPath(`/ipns/${pointer.domain}`) : undefined
}

function next (value: string, from: string): PathTarget {
  const target = parseContentPath(value)
  if (target === undefined) throw new ResolutionError('unsupported', `${from} points at ${value}, which this build cannot load`)
  return target
}

/** Throws a ResolutionError. `steps` holds only the hops after the contenthash itself. */
export async function followPointer (pointer: ContentPointer, resolvers: PointerResolvers, signal: AbortSignal, onRefusal: (refusal: Refusal) => void): Promise<{ root: CID, steps: FollowedStep[] }> {
  let target = targetOf(pointer)
  if (target === undefined) throw new ResolutionError('unsupported', pointer.kind === 'unsupported' ? `${pointer.protocol} content is not supported` : ('type' in pointer && pointer.type === TYPE) ? 'malformed contenthash' : `a record of kind ${'type' in pointer ? pointer.type : pointer.kind} is not IPFS content`)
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
