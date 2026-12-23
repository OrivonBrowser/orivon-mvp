// What an install holds a Crypto and an Address list to. The wallet asks an installed Crypto through `CRYPTO_RULES_0_1` and an Address
// list through `ADDRESS_LIST_0_1`, so the tests of the coin's own module (`ETH_0_1`, `NOSTR_0_1`) run through the proxy the wallet would use,
// over a test Account that holds a published key and a test network that answers the chain only; the person's Account is never reached.
// Where the installed Crypto alone reads and checks its coin (`ConformanceDeps.onePath`), it is held to the published addresses of the coin through `addressFromKey`, and to no signature.
// A list is asked what it describes and held to the coin's keys and to the lists the wallet offers already. Nothing here writes.
import { parseStandardCode, moduleCodeOf } from '../../broker/policy/standard-code.js'
import type { AddressListIntegration, CryptoIntegration, Integration, IntegrationType, StandardCode } from '../../contracts/index.js'
import { ACCOUNT_CODE, INSTALLABLE_CRYPTO_CODES, LISTABLE_CODES } from '../../integrations/dependency-graph.js'
import type { ConformanceInvoke, ConformanceReport } from '../../standards/conformance.js'
import { runConformance } from '../../standards/conformance.js'
import { btcConformanceFor, conformanceNet as btcNet } from '../../wallet/btc/conformance.js'
import { BTC_SPELLING } from '../../wallet/btc/btc-code.js'
import { conformanceNet as ethNet, ethConformanceInvoke } from '../../wallet/eth/conformance.js'
import { ETH_SPELLING } from '../../wallet/eth/eth-code.js'
import { pinOfList } from '../../wallet/address-list.js'
import type { AddressListInfo } from '../../wallet/address-list.js'
import { listFits } from '../../wallet/compatibility.js'
import { parseTemplate, templatesCollide } from '../../wallet/key-list.js'
import { createConformanceAccount, nostrConformanceInvoke } from '../../wallet/nostr/conformance.js'
import { NOSTR_SPELLING } from '../../wallet/nostr/nostr-code.js'
import { addressRowsOf } from '../../standards/coins/address-rows.js'
import { formatsOf, payloadTypesOf } from '../../standards/coins/index.js'
import { CRYPTO_REQUIRES } from '../wallet/builtins.js'
import { BTC_READ_CODE, ETH_READ_CODE } from '../wallet/net-reads.js'
import { createIntegrationAddressList, declaredListCall, ADDRESS_LIST_CODE } from '../wallet/integration-address-list.js'
import type { AddressListCall } from '../wallet/integration-address-list.js'
import { createIntegrationCrypto, CRYPTO_RULES_CODE } from '../wallet/integration-crypto.js'
import { addressMoved, addressUnchecked, conformanceFailed, listNotDeclared, listUnusable, nodeNotStarted, nodeNotStopped, nodeUnchecked } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { accountOnTheFly, keysOnTheFly, ownCoinOnTheFly, walletCoin } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import type { CheckNetworks } from './node-hosting.js'

/** The refusal of a declaration that lists a coin the build cannot hold an installed Crypto or Address list to. */
export function walletCodeRefusals (declaration: { readonly type: string, readonly codes?: readonly StandardCode[] }): readonly Refusal[] {
  if (declaration.type !== 'crypto' && declaration.type !== 'address-list') return []
  const shipped = declaration.type === 'crypto' ? INSTALLABLE_CRYPTO_CODES.filter((code) => addressRowsOf(code).length > 0) : LISTABLE_CODES
  const wrong = (declaration.codes ?? []).filter((code) => !shipped.includes(code) || payloadTypesOf(code).length === 0)
  return wrong.length === 0 ? [] : [walletCoin(declaration.type, shipped, wrong)]
}

/** The types that hold the person's keys themselves: an installed one answers for the browser, and none runs for one site alone. A Crypto only asks for the keys, so it is not one. */
const KEY_HOLDERS: ReadonlySet<IntegrationType> = new Set<IntegrationType>(['account'])

/**
 * What a site's own integration is held to in place of `walletCodeRefusals`. Its crypto answers a coin that site itself defines (a code whose definer is the site's own host) to that site alone, never
 * one the wallet asks an installed Crypto for, and the only integration of a site's own that may use the person's Account is such a crypto: a type
 * that can reach a network would carry what the Account derives out.
 */
export function onTheFlyWalletRefusals (declaration: Integration, origin: string): readonly Refusal[] {
  if (KEY_HOLDERS.has(declaration.type)) return [keysOnTheFly(declaration.type)]
  if (declaration.type === 'address-list') return walletCodeRefusals(declaration)
  if (declaration.type !== 'crypto') {
    return (declaration.uses ?? []).some((use) => moduleCodeOf(use.code) === ACCOUNT_CODE) ? [accountOnTheFly(declaration.type)] : []
  }
  const site = URL.canParse(origin) ? new URL(origin).hostname : undefined
  const foreign = declaration.codes.filter((code) => site === undefined || parseStandardCode(code)?.definer !== site)
  return foreign.length === 0 ? [] : [ownCoinOnTheFly(foreign)]
}

/** `lists` is how each code of an Address list described itself, pinned in the grant record. */
export type WalletOutcome = { readonly report: ConformanceReport | undefined, readonly lists?: Readonly<Record<string, string>> }
type Outcome = WalletOutcome | { readonly refusal: RunRefusal }

const add = (total: ConformanceReport | undefined, next: ConformanceReport): ConformanceReport => total === undefined ? next : {
  passed: total.passed + next.passed, answered: total.answered + next.answered, ran: total.ran + next.ran, skipped: total.skipped + next.skipped, failed: []
}

type MakeCrypto = (builtin: Parameters<typeof createIntegrationCrypto>[0]['builtin']) => ReturnType<typeof createIntegrationCrypto>

/** How the vectors of each coin the build can test an installed Crypto for reach it, through the proxy the wallet uses, signed by the test Account. A coin with a coin file and no entry here has no test yet. */
const CONFORMANCE_DRIVERS: Readonly<Record<string, (make: MakeCrypto) => ConformanceInvoke>> = {
  NOSTR_0_1: (make) => nostrConformanceInvoke(make(NOSTR_SPELLING), createConformanceAccount()),
  ETH_0_1: (make) => ethConformanceInvoke(() => make(ETH_SPELLING)),
  BTC_0_1: (make) => btcConformanceFor(make(BTC_SPELLING))
}

/**
 * What answers the codes an installed Crypto uses while its vectors run, for each coin it can be held to. The host has no network and no grant, and the vectors sign over a test chain
 * (the vectors' own network: it answers what the coin's vectors need and refuses every other read), so a Crypto that reads the chain through its host is answered by that chain and
 * never by the person's nodes.
 */
const CHECK_NETWORKS: Readonly<Record<string, CheckNetworks>> = {
  ETH_0_1: { [ETH_READ_CODE]: ethNet },
  BTC_0_1: { [BTC_READ_CODE]: btcNet }
}

/** The networks the host of `declaration` is tested with: those of the coins it lists, none for an Address list, which reads no chain. */
function checkNetworksOf (declaration: CryptoIntegration | AddressListIntegration): CheckNetworks | undefined {
  if (declaration.type !== 'crypto') return undefined
  const of = declaration.codes.flatMap((code) => Object.hasOwn(CHECK_NETWORKS, code) ? [CHECK_NETWORKS[code] as CheckNetworks] : [])
  return of.length === 0 ? undefined : Object.assign({}, ...of) as CheckNetworks
}

function cryptoInvoke (code: StandardCode, call: ConformanceInvoke): ConformanceInvoke | undefined {
  const requires = CRYPTO_REQUIRES[code]
  const driver = Object.hasOwn(CONFORMANCE_DRIVERS, code) ? CONFORMANCE_DRIVERS[code] : undefined
  if (requires === undefined || driver === undefined) return undefined
  return driver((builtin) => createIntegrationCrypto({ code, by: { id: 'install-check', name: 'the Crypto being installed' }, requires, builtin, call, strike: () => undefined }))
}

async function checkCrypto (declaration: CryptoIntegration, invoke: (code: string) => ConformanceInvoke, deps: ConformanceDeps): Promise<Outcome> {
  let total: ConformanceReport | undefined
  const interfaceModule = deps.registry.lookup(CRYPTO_RULES_CODE)
  if (interfaceModule !== null) {
    const report = await runConformance(interfaceModule, invoke(CRYPTO_RULES_CODE), { groups: deps.registry.groupsFor(CRYPTO_RULES_CODE) })
    if (report.failed.length > 0) return { refusal: conformanceFailed(declaration.name, CRYPTO_RULES_CODE, report.failed.length, report.ran) }
  }
  for (const code of declaration.codes) {
    if (deps.onePath === true) {
      const spelled = await checkAddresses(declaration, code, invoke(CRYPTO_RULES_CODE), deps)
      if ('refusal' in spelled) return spelled
      total = add(total, spelled)
      continue
    }
    const module = deps.registry.lookup(code)
    const through = cryptoInvoke(code, invoke(CRYPTO_RULES_CODE))
    if (module === null || through === undefined) return { refusal: conformanceFailed(declaration.name, code, 1, 1) }
    const report = await runConformance(module, through, { groups: deps.registry.groupsFor(code) })
    if (report.failed.length > 0) {
      console.warn(`[integrations] ${declaration.name} failed its tests for ${code}: ${report.failed.map((failure) => `${failure.fn} ${failure.reason}`).join('; ')}`)
      return { refusal: conformanceFailed(declaration.name, code, report.failed.length, report.ran) }
    }
    total = add(total, report)
  }
  return { report: total }
}

/** What one code's published addresses hold a Crypto to: every row spelled as published, asked through `addressFromKey`. */
async function checkAddresses (declaration: CryptoIntegration, code: StandardCode, call: ConformanceInvoke, deps: ConformanceDeps): Promise<ConformanceReport | { readonly refusal: RunRefusal }> {
  const rows = addressRowsOf(code)
  if (deps.registry.lookup(code) === null || rows.length === 0) return { refusal: conformanceFailed(declaration.name, code, 1, 1) }
  const wrong: string[] = []
  for (const row of rows) {
    let spelled: unknown
    try {
      spelled = await call('addressFromKey', [code, row.publicKey.slice(), row.path, row.format ?? null])
    } catch {
      spelled = undefined
    }
    if (spelled !== row.address) wrong.push(`${row.path} ${row.format ?? ''}`.trim())
  }
  if (wrong.length > 0) {
    console.warn(`[integrations] ${declaration.name} did not spell the published addresses of ${code}: ${wrong.join('; ')}`)
    return { refusal: conformanceFailed(declaration.name, code, wrong.length, rows.length) }
  }
  for (const { site, publicKey, path, format, address } of deps.heldAddresses?.(code) ?? []) {
    const spelled = await call('addressFromKey', [code, publicKey.slice(), path, format ?? null]).catch(() => null)
    if (typeof spelled !== 'string') return { refusal: addressUnchecked(declaration.name, site) }
    if (spelled !== address) return { refusal: addressMoved(declaration.name, site) }
  }
  return { passed: rows.length, answered: rows.length, ran: rows.length, skipped: 0, failed: [] }
}

/** What holds an Address list's description to the coin's keys and to the lists the wallet offers already: the pin it is recorded under, or why it is refused. Reads the description and the profile, and starts nothing. */
function listFit (declaration: AddressListIntegration, code: StandardCode, described: AddressListInfo, deps: ConformanceDeps): { readonly pin: string } | { readonly refusal: RunRefusal } {
  // A list that only shows addresses has no view in this version of Orivon, so it would carry the badge and do nothing.
  if (described.kind === 'fixed') return { refusal: listUnusable(declaration.name, code, 'only shows addresses, which this version of Orivon cannot show yet') }
  const fit = listFits(described, CRYPTO_REQUIRES[code])
  if (!fit.ok) return { refusal: listUnusable(declaration.name, code, fit.reason === 'outside-crypto' ? 'is outside the keys of the coin' : 'is not a path with exactly one {i}') }
  const clash = (deps.offeredLists?.(code) ?? []).find((offered) => {
    const other = parseTemplate(offered.pathTemplate)
    return other !== null && templatesCollide(fit.template, other)
  })
  if (clash !== undefined) return { refusal: listUnusable(declaration.name, code, `would give an address that ${clash.label} gives to another site`) }
  return { pin: pinOfList(described) }
}

async function checkList (declaration: AddressListIntegration, invoke: (code: string) => ConformanceInvoke, deps: ConformanceDeps): Promise<Outcome> {
  let total: ConformanceReport | undefined
  const pins: Record<string, string> = {}
  const interfaceModule = deps.registry.lookup(ADDRESS_LIST_CODE)
  if (interfaceModule !== null) {
    const report = await runConformance(interfaceModule, invoke(ADDRESS_LIST_CODE), { groups: deps.registry.groupsFor(ADDRESS_LIST_CODE) })
    if (report.failed.length > 0) return { refusal: conformanceFailed(declaration.name, ADDRESS_LIST_CODE, report.failed.length, report.ran) }
    total = report
  }
  for (const code of declaration.codes) {
    const list = createIntegrationAddressList({
      id: declaration.id, code, label: declaration.name,
      formats: formatsOf(code),
      call: invoke(ADDRESS_LIST_CODE), strike: () => undefined
    })
    const described = await list.describe()
    if (described === undefined) return { refusal: listUnusable(declaration.name, code, 'does not follow the standard') }
    const fit = listFit(declaration, code, described, deps)
    if ('refusal' in fit) return fit
    pins[code] = fit.pin
    // The description is a check of its own: it ran, it passed, and it expected an answer.
    total = add(total, { passed: 1, answered: 1, ran: 1, skipped: 0, failed: [] })
  }
  return { report: total, lists: pins }
}

/**
 * What an Address list hosted as `data` is held to, with no host: the path its declaration names for each of its codes, held to the bounds of an answer
 * from a page, to the coin's keys and to the lists the wallet offers already, and pinned. A code the declaration names no path for is refused, never pinned blind.
 */
async function checkDeclaredList (declaration: AddressListIntegration, call: AddressListCall, deps: ConformanceDeps): Promise<Outcome> {
  const pins: Record<string, string> = {}
  for (const code of declaration.codes) {
    const path = declaration.paths?.find((each) => each.code === code)
    if (path === undefined) return { refusal: listNotDeclared(declaration.name, code) }
    if (path.format !== undefined && !formatsOf(code).includes(path.format)) return { refusal: listUnusable(declaration.name, code, 'names a spelling of the key the coin does not have') }
    const described = await createIntegrationAddressList({ id: declaration.id, code, label: declaration.name, formats: formatsOf(code), call, strike: () => undefined }).describe()
    if (described === undefined) return { refusal: listUnusable(declaration.name, code, 'does not follow the standard') }
    const fit = listFit(declaration, code, described, deps)
    if ('refusal' in fit) return fit
    pins[code] = fit.pin
  }
  return { report: undefined, lists: pins }
}

/** A Crypto the build carries is held to what its host path reads without a host: the module of each code and the coin's test driver must be in this build. */
function checkCarriedCrypto (declaration: CryptoIntegration, deps: ConformanceDeps): Outcome {
  for (const code of declaration.codes) {
    const tested = deps.onePath === true ? addressRowsOf(code).length > 0 : Object.hasOwn(CONFORMANCE_DRIVERS, code)
    if (deps.registry.lookup(code) === null || CRYPTO_REQUIRES[code] === undefined || !tested) return { refusal: conformanceFailed(declaration.name, code, 1, 1) }
  }
  return { report: undefined }
}

/**
 * A Crypto, or an Address list hosted as a page, is tested through its host: the host is started over the pinned bundle with no network and no grant, the
 * checks go through its channel, and the host is ended before the answer, whatever the answer is. An Address list hosted as `data` starts none (`checkDeclaredList`),
 * and neither does a Crypto the build carries (`checkCarriedCrypto`).
 */
export async function checkWalletCode (declaration: CryptoIntegration | AddressListIntegration, deps: ConformanceDeps): Promise<Outcome> {
  const { name } = declaration
  const declared = declaredListCall(declaration)
  if (declaration.type === 'address-list' && declared !== undefined) return await checkDeclaredList(declaration, declared, deps)
  if (declaration.type === 'crypto' && deps.carried === true) return checkCarriedCrypto(declaration, deps)
  if (deps.startNode === undefined) return { refusal: nodeUnchecked(name) }
  // A Crypto held to its addresses alone reads no chain, so its host is given no network.
  const started = await deps.startNode(declaration, deps.onePath === true ? undefined : checkNetworksOf(declaration))
  if (!started.ok) return { refusal: nodeNotStarted(name, started.reason) }
  let checked: Outcome
  try {
    checked = declaration.type === 'crypto' ? await checkCrypto(declaration, started.invokeFor, deps) : await checkList(declaration, started.invokeFor, deps)
  } catch (error) {
    await started.end().catch(() => undefined)
    throw error
  }
  try {
    await started.end()
  } catch (error) {
    console.warn(`[integrations] the host of ${name} did not end after its tests: ${String(error)}`)
    return { refusal: nodeNotStopped(name) }
  }
  return checked
}
