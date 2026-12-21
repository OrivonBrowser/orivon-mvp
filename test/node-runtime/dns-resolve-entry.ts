// Bundled against the shim by ./e2e-node-net-dns-http-tls.test.ts into the fixture app's page script: `dns.resolve4` while no
// server is set, which a page answers through the browser's own name resolution. The test names two hosts the page holds a
// grant for (`globalThis.dnsResolveNames`): one the browser resolves, one it does not. The cases are the answer in the
// callback and promise forms, the failures Node words (`queryA ENOTFOUND <host>`), the empty server list a resolver
// starts with, what `setServers` accepts and refuses, and the constants a library compares codes with.
import * as dns from 'dns'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a call that should have thrown threw, in the fields an app branches on; `threw: false` when it returned. */
export type Raised = { threw: false } | { threw: true, name: string, code: string | undefined, message: string }

/** What a failed `resolve4` carries: the fields `queryError` words in Node, and the message they make. */
export interface Failure { name: string, code: string | undefined, syscall: string | undefined, hostname: string | undefined, message: string }

export interface DnsResolveResults {
  /** `resolve4` and `resolve` of the host the browser resolves, in each form that reaches it. */
  readonly resolved?: Outcome<{
    callback: string[]
    promise: string[]
    withTtl: Array<{ address: string, ttl: number }>
    resolveNoType: string[]
    resolveA: string[]
    resolveCallback: string[]
    resolveCallbackA: string[]
  }>
  /** What fails: a host that does not exist (both forms), and a host with no IPv6 address asked for one. */
  readonly failures?: Outcome<{ missingCallback: Failure | null, missingPromise: Failure | null, noAddressOfFamily: Failure | null }>
  /** The arguments `resolve4` checks before it asks anybody. */
  readonly argumentErrors?: Outcome<Record<string, Raised>>
  /** The server lists: what the module and a new `Resolver` start with, what a `Resolver` takes and keeps, and what it refuses. */
  readonly servers?: Outcome<{
    moduleDefault: string[]
    resolverDefault: string[]
    accepted: string[]
    emptied: string[]
    keptAfterRefusal: string[]
    errors: Record<string, Raised>
  }>
  /** The result order a lookup follows, and its refusal of another value. */
  readonly order?: Outcome<{ initial: string, error: Raised }>
  /** The constants of Node's resolver. */
  readonly constants?: Outcome<Record<string, string | number>>
  readonly error?: string
}

interface Names { resolves: string, missing: string }

const names = (): Names => (globalThis as unknown as { dnsResolveNames: Names }).dnsResolveNames

function raises (step: () => unknown): Raised {
  try {
    step()
    return { threw: false }
  } catch (error) {
    const { name, code, message } = error as { name: string, code?: string, message: string }
    return { threw: true, name, code, message }
  }
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

function failureOf (error: unknown): Failure {
  const { name, code, syscall, hostname, message } = error as Failure
  return { name, code, syscall, hostname, message }
}

/** The failure a call ends with, or null when it answered. */
async function failed (step: () => Promise<unknown>): Promise<Failure | null> {
  try {
    await step()
    return null
  } catch (error) {
    return failureOf(error)
  }
}

async function viaCallback (name: string): Promise<string[]> {
  return await new Promise((resolve, reject) => {
    dns.resolve4(name, (error, addresses) => { if (error !== null) reject(error); else resolve(addresses) })
  })
}

/** `dns.resolve` with a callback: with no record type, and with `'A'`. */
async function resolveViaCallback (name: string, rrtype?: 'A'): Promise<string[]> {
  return await new Promise((resolve, reject) => {
    const done = (error: Error | null, addresses: string[]): void => { if (error !== null) reject(error); else resolve(addresses) }
    if (rrtype === undefined) dns.resolve(name, done); else dns.resolve(name, rrtype, done)
  })
}

async function viaCallbackFailure (name: string): Promise<Failure | null> {
  return await new Promise((resolve) => {
    dns.resolve4(name, (error) => { resolve(error === null ? null : failureOf(error)) })
  })
}

async function resolved (): Promise<NonNullable<DnsResolveResults['resolved']>> {
  const name = names().resolves
  return {
    callback: await viaCallback(name),
    promise: await dns.promises.resolve4(name),
    withTtl: await dns.promises.resolve4(name, { ttl: true }),
    resolveNoType: await dns.promises.resolve(name),
    resolveA: await dns.promises.resolve(name, 'A'),
    resolveCallback: await resolveViaCallback(name),
    resolveCallbackA: await resolveViaCallback(name, 'A')
  }
}

async function failures (): Promise<NonNullable<DnsResolveResults['failures']>> {
  return {
    missingCallback: await viaCallbackFailure(names().missing),
    missingPromise: await failed(async () => await dns.promises.resolve4(names().missing)),
    noAddressOfFamily: await failed(async () => await dns.promises.resolve6(names().resolves))
  }
}

function argumentErrors (): NonNullable<DnsResolveResults['argumentErrors']> {
  const untyped = dns.resolve4 as unknown as (...args: unknown[]) => void
  return {
    nameNotAString: raises(() => { untyped(5, () => {}) }),
    noCallback: raises(() => { untyped('example.test') }),
    callbackNotAFunction: raises(() => { untyped('example.test', 5) })
  }
}

function servers (): NonNullable<DnsResolveResults['servers']> {
  const resolver = new dns.Resolver()
  const set = (list: unknown): void => { resolver.setServers(list as string[]) }
  const moduleDefault = dns.getServers()
  const resolverDefault = resolver.getServers()
  set(['1.2.3.4', '1.2.3.4:5353', '[2001:db8::1]:54', '2001:db8::2'])
  const accepted = resolver.getServers()
  set([])
  const emptied = resolver.getServers()
  set(['9.9.9.9'])
  const errors = {
    notAnAddress: raises(() => { set(['9.9.9.9', 'nope']) }),
    portNotANumber: raises(() => { set(['1.2.3.4:abc']) }),
    listNotAnArray: raises(() => { set('1.2.3.4') }),
    entryNotAString: raises(() => { set([5]) })
  }
  // A list that is refused changes nothing.
  return { moduleDefault, resolverDefault, accepted, emptied, keptAfterRefusal: resolver.getServers(), errors }
}

function order (): NonNullable<DnsResolveResults['order']> {
  return {
    initial: dns.getDefaultResultOrder(),
    error: raises(() => { dns.setDefaultResultOrder('x' as 'verbatim') })
  }
}

function constants (): NonNullable<DnsResolveResults['constants']> {
  const { NODATA, NOTFOUND, TIMEOUT, CONNREFUSED, SERVFAIL, REFUSED, CANCELLED, ADDRCONFIG, V4MAPPED, ALL } = dns
  return { NODATA, NOTFOUND, TIMEOUT, CONNREFUSED, SERVFAIL, REFUSED, CANCELLED, ADDRCONFIG, V4MAPPED, ALL }
}

async function run (): Promise<DnsResolveResults> {
  return {
    resolved: await attempt(resolved),
    failures: await attempt(failures),
    argumentErrors: await attempt(argumentErrors),
    servers: await attempt(servers),
    order: await attempt(order),
    constants: await attempt(constants)
  }
}

;(globalThis as unknown as { dnsResolveE2e: { run: () => Promise<DnsResolveResults> } }).dnsResolveE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
