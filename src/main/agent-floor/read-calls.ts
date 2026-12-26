// Which calls of an AI agent send an address out, read from the call by what the module of its code says of the function (`sends`): the fields it names,
// never the text of the arguments, and never what a provider would make of them. A function whose module says nothing is no read here. Pure; no Electron.
import type { StandardRegistryView } from '../../standards/registry.js'
import { normalAddress, readKey, withoutSlashes } from './address-keys.js'

/** `page` for a web address; for any other, the scheme its module shows it under. */
export type ReadKind = string

/** The kind of a read of a web address. */
export const PAGE: ReadKind = 'page'
/** The kind of a name looked up: shown as the name alone, since no address is made of it. */
export const NAME: ReadKind = 'name'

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

/**
 * The address the call `code` `fn` with `args` sends out, or undefined when it is no read of one: a function whose module says no `sends`, or an argument
 * that is no text. With no scheme the address is a web address, read when it is an http or https address within the length a read can name; under a scheme
 * it is any text that is not empty, since only a provider can say what it would refuse and the one that answers is not known here. Any other text in the
 * place of an address is `malformed`, so what a provider might make of it never goes unasked.
 */
export function addressReadOf (view: ReadShapes, code: string, fn: string, args: readonly unknown[]): AddressRead | MalformedAddress | undefined {
  const module = view.lookup(code)
  if (module === null || !Object.hasOwn(module.functions, fn)) return undefined
  const spec = module.functions[fn]
  const sends = spec?.sends
  if (spec === undefined || sends === undefined) return undefined
  const fields = spec.args
  const field = (name: string | undefined): unknown => {
    const index = fields.findIndex((arg) => arg.name === name)
    return index < 0 ? undefined : args[index]
  }
  const address = field(sends.address)
  if (typeof address !== 'string') return undefined
  const scheme = sends.schemeArg === undefined ? sends.scheme : field(sends.schemeArg)
  if (scheme !== undefined && typeof scheme !== 'string') return undefined
  if (scheme === undefined) {
    const key = normalAddress(address)
    return key === undefined ? { kind: PAGE, malformed: true } : { kind: PAGE, key, shown: key, target: new URL(key).origin }
  }
  if (address.trim() === '') return { kind: scheme, malformed: true }
  const named = sends.path === undefined ? undefined : field(sends.path)
  const path = typeof named === 'string' ? named : undefined
  const inside = withoutSlashes(path ?? '')
  return { kind: scheme, key: readKey(address, path), shown: scheme === NAME ? address : `${scheme}://${address}${inside === '' ? '' : `/${inside}`}`, target: sends.to }
}

/** The content id, reference, name or address the call reads, as its argument holds it and without the path inside it; undefined when it is no read. */
export function readSource (view: ReadShapes, code: string, fn: string, args: readonly unknown[]): string | undefined {
  const module = view.lookup(code)
  const spec = module !== null && Object.hasOwn(module.functions, fn) ? module.functions[fn] : undefined
  const index = spec?.sends === undefined ? -1 : spec.args.findIndex((arg) => arg.name === spec.sends?.address)
  const address = index < 0 ? undefined : args[index]
  return typeof address === 'string' ? address : undefined
}
