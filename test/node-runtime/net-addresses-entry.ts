// Bundled against the shim by ./e2e-node-net-dns-http-tls.test.ts into the fixture app's page script: the parts of `net` that
// are values and need no connection. `isIP`, `isIPv4` and `isIPv6` on the inputs a validator gets wrong, a `BlockList` of
// every kind of rule and what `check` and `rules` answer, a `SocketAddress` made and parsed, and the auto-select-family
// defaults with the errors that refuse a bad value. Node 24 gives the same answers to every case.
import * as net from 'net'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a call that should have thrown threw, in the fields an app branches on; `threw: false` when it returned. */
export type Raised = { threw: false } | { threw: true, name: string, code: string | undefined, message: string }

export interface NetAddressResults {
  /** For each input, named as `label` names it: what `isIP`, `isIPv4` and `isIPv6` answer. */
  readonly isIp?: Outcome<Record<string, [isIP: number, isIPv4: boolean, isIPv6: boolean]>>
  /** A list of one address, one range and one subnet of each family: its `rules`, newest first, and what `check` says of each probe, named `address (family)`. */
  readonly blockList?: Outcome<{
    rules: readonly string[]
    checks: Record<string, boolean>
    socketAddressBlocked: boolean
    isBlockList: [boolean, boolean]
  }>
  /** The refusals of `BlockList`'s methods. */
  readonly blockListErrors?: Outcome<Record<string, Raised>>
  /** A `SocketAddress` made from options and from `parse`: `address`, `port`, `family` and `flowlabel` of each, and `parse`'s `undefined`. */
  readonly socketAddress?: Outcome<{
    made: Array<{ address: string, port: number, family: string, flowlabel: number }>
    parsed: Array<{ address: string, port: number, family: string }>
    unparsable: boolean[]
    json: unknown
  }>
  /** The refusals of the `SocketAddress` constructor. */
  readonly socketAddressErrors?: Outcome<Record<string, Raised>>
  /** The auto-select-family defaults as read, as set, and the refusals of a bad value. */
  readonly autoSelectFamily?: Outcome<{
    defaults: { enabled: boolean, attemptTimeout: number }
    afterSet: { enabled: boolean, attemptTimeout: number }
    clampedTimeout: number
    errors: Record<string, Raised>
    restored: { enabled: boolean, attemptTimeout: number }
  }>
  readonly error?: string
}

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

/** Inputs where a hand-written check and Node's disagree: a leading zero, a zone, a mapped address, a bracket, a non-string. */
const INPUTS: unknown[] = [
  '1.2.3.4', '01.2.3.4', '256.1.1.1', '1.2.3', '1.2.3.4.',
  '::1', 'fe80::1%eth0', 'fe80::1%', '::ffff:1.2.3.4', '::ffff:01.2.3.4', '1::2::3', '[::1]', '1:2:3:4:5:6:7:8:9',
  '', 1234, null
]

/** A string input is its own label; any other is its text and type, so `1234` and `'1234'` stay apart. */
const label = (input: unknown): string => typeof input === 'string' ? input : `${String(input)} as ${typeof input}`

function isIp (): NonNullable<NetAddressResults['isIp']> {
  return Object.fromEntries(INPUTS.map((input) => [label(input), [net.isIP(input as string), net.isIPv4(input as string), net.isIPv6(input as string)]]))
}

/** Probes for the list below: each is either in it or one step outside of it. */
const PROBES: ReadonlyArray<readonly [string, 'ipv4' | 'ipv6']> = [
  ['10.0.0.1', 'ipv4'], ['10.0.0.2', 'ipv4'],
  ['192.168.1.9', 'ipv4'], ['192.168.1.10', 'ipv4'], ['192.168.1.15', 'ipv4'], ['192.168.1.20', 'ipv4'], ['192.168.1.21', 'ipv4'],
  ['172.16.5.5', 'ipv4'], ['172.32.0.1', 'ipv4'],
  ['fd00::f', 'ipv6'], ['fd00::10', 'ipv6'], ['fd00::18', 'ipv6'], ['fd00::20', 'ipv6'], ['fd00::21', 'ipv6'],
  ['::1', 'ipv6'], ['::2', 'ipv6'], ['2001:db8::5', 'ipv6'], ['2001:db9::5', 'ipv6'],
  ['::ffff:10.0.0.1', 'ipv4'], ['::ffff:10.0.0.1', 'ipv6'], ['10.0.0.1', 'ipv6']
]

function blockList (): NonNullable<NetAddressResults['blockList']> {
  const list = new net.BlockList()
  list.addAddress('10.0.0.1')
  list.addAddress('::1', 'ipv6')
  list.addRange('192.168.1.10', '192.168.1.20')
  list.addRange('fd00::10', 'fd00::20', 'ipv6')
  list.addSubnet('172.16.0.0', 12)
  list.addSubnet('2001:db8::', 32, 'ipv6')
  return {
    rules: list.rules,
    checks: Object.fromEntries(PROBES.map(([address, family]) => [`${address} (${family})`, list.check(address, family)])),
    socketAddressBlocked: list.check(new net.SocketAddress({ address: '10.0.0.1' })),
    isBlockList: [net.BlockList.isBlockList(list), net.BlockList.isBlockList({})]
  }
}

function blockListErrors (): NonNullable<NetAddressResults['blockListErrors']> {
  const list = new net.BlockList()
  const untyped = list as unknown as Record<string, (...args: unknown[]) => unknown>
  return {
    addressNotAnAddress: raises(() => { list.addAddress('nope') }),
    addressNotAString: raises(() => { untyped.addAddress?.(5) }),
    subnetPrefixV4: raises(() => { list.addSubnet('10.0.0.0', 33) }),
    subnetPrefixV6: raises(() => { list.addSubnet('::', 129, 'ipv6') }),
    rangeWithoutEnd: raises(() => { untyped.addRange?.('1.1.1.1') }),
    checkNotAString: raises(() => { untyped.check?.(5) })
  }
}

function socketAddress (): NonNullable<NetAddressResults['socketAddress']> {
  const describe = (value: net.SocketAddress): { address: string, port: number, family: string, flowlabel: number } =>
    ({ address: value.address, port: value.port, family: value.family, flowlabel: value.flowlabel })
  const parsedAs = (text: string): { address: string, port: number, family: string } => {
    const parsed = net.SocketAddress.parse(text) as net.SocketAddress
    return { address: parsed.address, port: parsed.port, family: parsed.family }
  }
  return {
    made: [
      describe(new net.SocketAddress({ address: '1.2.3.4', port: 8080 })),
      describe(new net.SocketAddress({})),
      describe(new net.SocketAddress({ address: '::1', family: 'ipv6', port: 1, flowlabel: 5 })),
      describe(new net.SocketAddress({ family: 'IPv6' } as unknown as net.SocketAddressInitOptions))
    ],
    parsed: [parsedAs('1.2.3.4:8080'), parsedAs('[::1]:443'), parsedAs('1.2.3.4:65535')],
    unparsable: ['nope', '1.2.3.4:99999'].map((text) => net.SocketAddress.parse(text) === undefined),
    json: JSON.parse(JSON.stringify(new net.SocketAddress({ address: '1.2.3.4', port: 80 })))
  }
}

function socketAddressErrors (): NonNullable<NetAddressResults['socketAddressErrors']> {
  const make = (options: unknown): net.SocketAddress => new net.SocketAddress(options as net.SocketAddressInitOptions)
  return {
    notAnAddress: raises(() => make({ address: 'nope' })),
    portTooBig: raises(() => make({ port: 65536 })),
    badFamilyName: raises(() => make({ family: 'x' })),
    familyNumber: raises(() => make({ family: 4 })),
    optionsNotAnObject: raises(() => make(5))
  }
}

function autoSelectFamily (): NonNullable<NetAddressResults['autoSelectFamily']> {
  const read = (): { enabled: boolean, attemptTimeout: number } => ({ enabled: net.getDefaultAutoSelectFamily(), attemptTimeout: net.getDefaultAutoSelectFamilyAttemptTimeout() })
  const defaults = read()
  net.setDefaultAutoSelectFamily(false)
  net.setDefaultAutoSelectFamilyAttemptTimeout(500)
  const afterSet = read()
  // A timeout below 10 ms is raised to 10, as Node does.
  net.setDefaultAutoSelectFamilyAttemptTimeout(5)
  const clampedTimeout = net.getDefaultAutoSelectFamilyAttemptTimeout()
  const errors = {
    enabledNotBoolean: raises(() => { net.setDefaultAutoSelectFamily(1 as unknown as boolean) }),
    timeoutNotANumber: raises(() => { net.setDefaultAutoSelectFamilyAttemptTimeout('5' as unknown as number) }),
    timeoutZero: raises(() => { net.setDefaultAutoSelectFamilyAttemptTimeout(0) }),
    timeoutNegative: raises(() => { net.setDefaultAutoSelectFamilyAttemptTimeout(-1) }),
    timeoutFraction: raises(() => { net.setDefaultAutoSelectFamilyAttemptTimeout(1.5) }),
    timeoutNaN: raises(() => { net.setDefaultAutoSelectFamilyAttemptTimeout(NaN) })
  }
  net.setDefaultAutoSelectFamily(defaults.enabled)
  net.setDefaultAutoSelectFamilyAttemptTimeout(defaults.attemptTimeout)
  return { defaults, afterSet, clampedTimeout, errors, restored: read() }
}

async function run (): Promise<NetAddressResults> {
  return {
    isIp: await attempt(isIp),
    blockList: await attempt(blockList),
    blockListErrors: await attempt(blockListErrors),
    socketAddress: await attempt(socketAddress),
    socketAddressErrors: await attempt(socketAddressErrors),
    autoSelectFamily: await attempt(autoSelectFamily)
  }
}

;(globalThis as unknown as { netAddressesE2e: { run: () => Promise<NetAddressResults> } }).netAddressesE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
