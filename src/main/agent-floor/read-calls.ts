// Which calls of an AI agent send an address out, read from the call by the shape of the code that defines it: the fields the module names, never the
// text of the arguments, and never what a provider would make of them. A code or function not listed is no read here. Pure; no Electron.
import type { StandardRegistryView } from '../../standards/registry.js'
import { normalAddress, readKey } from './address-keys.js'

export type ReadKind = 'page' | 'ipfs' | 'swarm'

/** What a read sends and to whom, as the record of what the agent was shown compares it and as the person is shown it. */
export interface AddressRead {
  readonly kind: ReadKind
  readonly key: string
  /** The address in full, as it will be sent. */
  readonly shown: string
  /** Who receives it, in words: the website, or the network. */
  readonly target: string
}

/**
 * A string where an address goes that no key can be made of: a web address that is no http or https address or is longer than a read can name, or an
 * empty content id or reference. Such a call is never read, since the rule cannot say what it would send or compare it with what the agent was shown.
 */
export interface MalformedAddress {
  readonly kind: ReadKind
  readonly malformed: true
}

export type ReadShapes = Pick<StandardRegistryView, 'lookup'>

/** The names of the fields of a function that hold the address (or content id, or reference) and, apart from it, a path inside. */
interface Shape {
  readonly kind: ReadKind
  readonly address: string
  readonly path?: string
  /** The scheme the address is shown with, when it is not its network's own (an IPNS name is read from the IPFS network and shown as `ipns://`). */
  readonly scheme?: string
}

const IPFS: Shape = { kind: 'ipfs', address: 'cid', path: 'path' }
/** A function that names a content id and no path inside it: a block, or the providers of the content. */
const IPFS_CID: Shape = { kind: 'ipfs', address: 'cid' }
const IPNS: Shape = { kind: 'ipfs', address: 'name', path: 'path', scheme: 'ipns' }
/** A function that names an IPNS key and no path inside it: the signed record of the name. */
const IPNS_KEY: Shape = { kind: 'ipfs', address: 'name', scheme: 'ipns' }
const SWARM: Shape = { kind: 'swarm', address: 'reference', path: 'path' }

/** The functions that send an address out, by the module that defines them. */
const SHAPES: Readonly<Record<string, Readonly<Record<string, Shape>>>> = {
  WEB_FETCH_0_1: { fetchText: { kind: 'page', address: 'url' } },
  IPFS_0_1: { get: IPFS, stat: IPFS },
  IPFS_0_2: { get: IPFS, stat: IPFS },
  IPFS_0_3: { get: IPFS, stat: IPFS, block: IPFS_CID, providers: IPFS_CID, nameGet: IPNS, resolve: IPNS, nameRecord: IPNS_KEY },
  SWARM_0_1: { get: SWARM },
  SWARM_0_2: { get: SWARM },
  SWARM_0_3: { get: SWARM, feedGet: SWARM }
}

const NETWORKS = { ipfs: { scheme: 'ipfs', target: 'the IPFS network' }, swarm: { scheme: 'bzz', target: 'the Swarm network' } } as const

/**
 * The address the call `code` `fn` with `args` sends out, or undefined when it is no read of one: a code or function not listed, or an argument that is
 * no text. A web address is read when it is an http or https address within the length a read can name; a content id or reference is any text that is not
 * empty, since only a provider can say what it would refuse and the one that answers is not known here. Any other text in the place of an address is
 * `malformed`, so what a provider might make of it never goes unasked.
 */
export function addressReadOf (view: ReadShapes, code: string, fn: string, args: readonly unknown[]): AddressRead | MalformedAddress | undefined {
  const module = view.lookup(code)
  if (module === null || !Object.hasOwn(SHAPES, module.code) || !Object.hasOwn(module.functions, fn)) return undefined
  const shapes = SHAPES[module.code]
  const shape = shapes !== undefined && Object.hasOwn(shapes, fn) ? shapes[fn] : undefined
  const fields = module.functions[fn]?.args
  if (shape === undefined || fields === undefined) return undefined
  const field = (name: string | undefined): unknown => {
    const index = fields.findIndex((arg) => arg.name === name)
    return index < 0 ? undefined : args[index]
  }
  const address = field(shape.address)
  if (typeof address !== 'string') return undefined
  if (shape.kind === 'page') {
    const key = normalAddress(address)
    return key === undefined ? { kind: 'page', malformed: true } : { kind: 'page', key, shown: key, target: new URL(key).origin }
  }
  if (address.trim() === '') return { kind: shape.kind, malformed: true }
  const named = field(shape.path)
  const path = typeof named === 'string' ? named : undefined
  const inside = (path ?? '').replace(/^\/+|\/+$/gu, '')
  const { scheme: networkScheme, target } = NETWORKS[shape.kind]
  const scheme = shape.scheme ?? networkScheme
  return { kind: shape.kind, key: readKey(address, path), shown: `${scheme}://${address}${inside === '' ? '' : `/${inside}`}`, target }
}
