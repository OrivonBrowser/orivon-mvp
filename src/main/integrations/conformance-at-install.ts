// What an install proves about the standard a site defines, and about the code an integration claims to provide, before
// either is written: the module is the file the site declared, it is a valid module for that code, a WebAssembly decoder
// it carries passes its own vectors in the decoder host, an integration that provides a code passes the vectors of
// the module that defines it, and the contracts a name resolver declares are the ones its node shows. Nothing here writes;
// the caller installs what passed.
import { createHash } from 'node:crypto'
import type { HeldAddress } from '../wallet/crypto-address-check.js'
import type { Integration, NameResolutionIntegration, StandardIntegration } from '../../contracts/index.js'
import { mayDefine } from '../../broker/policy/standard-code.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import { runConformance } from '../../standards/conformance.js'
import type { ConformanceInvoke, ConformanceReport } from '../../standards/conformance.js'
import { streamingFunctions, type StandardModule } from '../../standards/module-format.js'
import { createStandardRegistry } from '../../standards/registry.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { validateModule } from '../../standards/validate-module.js'
import { MAX_DECODER_BYTES, checkWasmLimits } from '../../standards/wasm-limits.js'
import { checkCode } from '../../wallet/eth/code-walk.js'
import { checkNameCallContracts } from '../../wallet/eth/name-call-check.js'
import type { ClaimedContract } from '../../wallet/eth/name-call-check.js'
import type { DecoderRunner } from '../standards/decoder-runner.js'
import { notRunnable } from './install-refusals.js'
import { codeWhy, declarationWhy, subjectOf } from './name-call-words.js'
import { SUPPORTED_CHAINS, readDeclared } from './name-call-reads.js'
import type { NameChain } from './name-call-reads.js'
import type { CheckNetworks, PageIntegration, StartedNode } from './node-hosting.js'
import { componentStreams, conformanceFailed, contractCodeRefused, contractDeclarationRefused, decoderFailed, decoderUnchecked, fileMissing, moduleHash, moduleInvalid, moduleWrongCode, nodeNotStarted, nodeNotStopped, nodeUnchecked } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** The most bytes a module's file may have. Official ones are a few kilobytes. */
export const MAX_MODULE_BYTES = 256 * 1024

/**
 * The browser's standards with the modules a site defines in the same install or update, which the browser holds only once the
 * change writes them. A node of the site is tested against the code the site defines. A module of a code `origin` itself defines
 * replaces the one held under that code, so a standard the site edited is tested as it will be held. A module of any other code the
 * browser holds is left out, so what the browser holds decides and a site cannot shadow another's standard. Modules that cannot be
 * held together throw, which refuses the change.
 */
export function withSiteStandards (held: StandardRegistryView, site: Iterable<StandardModule>, origin: string): StandardRegistryView {
  const offered = [...site]
  const ownCodes = new Set(offered.filter((module) => mayDefine(module.code, { official: false, host: origin })).map((module) => module.code))
  const known = new Set(held.list().map((module) => module.code))
  const added = offered.filter((module) => ownCodes.has(module.code) || !known.has(module.code))
  if (added.length === 0) return held
  return createStandardRegistry([...held.list().filter((module) => !ownCodes.has(module.code)), ...added]).asView()
}

/** The files of the bundle the site offers, by the path a declaration writes. */
export interface BundleFiles {
  readonly origin: string
  readonly read: (declaredPath: string, maxBytes: number) => Promise<Uint8Array | undefined>
}

export interface ConformanceDeps {
  readonly files: BundleFiles
  /** Runs a decoder's vectors in the decoder host; absent, a module that carries a WebAssembly decoder is refused. */
  readonly decoders?: Pick<DecoderRunner, 'checkVectors'> | undefined
  readonly registry: StandardRegistryView
  /** How the vectors of a code reach the integration that provides it. Absent for a code, its vectors that call the integration fail as unavailable. */
  readonly invokeFor?: ((integration: Integration, code: string) => ConformanceInvoke | undefined) | undefined
  /**
   * Starts the host of a page (a node, or a data source that runs as one) or of a component node over the bundle the install pinned for
   * its tests. Absent, such an integration cannot be tested here and is refused. The caller ends what it starts. `networks` is what answers the codes the integration uses
   * while it is tested, for a test that runs vectors which read a chain.
   */
  readonly startNode?: ((declaration: PageIntegration, networks?: CheckNetworks) => Promise<StartedNode>) | undefined
  /**
   * Tests to run beyond the ones a code's module carries, through the same way the integration is reached, for one declaration: the
   * tests of each scheme a protocol serves that Orivon defines. What it reports is counted with the module's own, and a failed test refuses
   * the install as a module's does. Absent, or undefined for a declaration it has no test for, a code is held to its module's vectors alone.
   */
  readonly extraConformance?: ((declaration: Integration, code: string, invoke: ConformanceInvoke) => Promise<ConformanceReport | undefined>) | undefined
  /**
   * The installed Crypto alone reads and checks its coin: a Crypto is held to the published addresses of each coin it lists, through `addressFromKey`, and to the vectors of the rules it is asked
   * through, and no signature; the contracts a name resolver declares are held to what a declaration may claim and no node is asked about their code, which the sheet reads at each use.
   * Left out, a Crypto is tested with its coin's signing vectors and the node is asked.
   */
  readonly onePath?: boolean | undefined
  /** The address each connected site of a coin has under the Crypto these files take the place of: the new ones are held to them as to the published ones. Absent for a Crypto that takes no place. */
  readonly heldAddresses?: ((code: string) => readonly HeldAddress[]) | undefined
  /** Reads the contracts a name resolver declares through the person's node. Absent, they are installed unchecked, and the signing sheet checks them each time. */
  readonly chain?: NameChain | undefined
  /** Of the groups a declaration covers for `code`, the ones its integration gave, which are the ones its vectors are held to: a node that left a group out whole leaves its vectors to whoever answers it. Absent, every group the declaration covers. */
  readonly answeredGroups?: ((integration: Integration, code: string, groups: readonly string[]) => Promise<readonly string[]>) | undefined
  /** The contracts the integrations already installed, and the ones installed before this in the same run, declare: a resolver may not declare one of them again. */
  readonly claims?: readonly ClaimedContract[] | undefined
  /** The Address lists of `code` the wallet offers already (the installed ones that are on): a new list may not give an address one of them gives to another site. Absent, none. */
  readonly offeredLists?: ((code: string) => readonly { readonly label: string, readonly pathTemplate: string }[]) | undefined
  /** Set for a declaration the build carries (`InstallRunDeps.carriedByBuild`): no test host is started for it, a decoder's vectors are not run, no node is asked about the contracts it declares, and what an Address list would answer is what the build declares. Every check that reads only the declaration, the files or the profile still runs. Absent for every other install. */
  readonly carried?: boolean
}

export type StandardCheck =
  | { readonly ok: true, readonly module: StandardModule, readonly conformance: ConformanceReport | undefined }
  | { readonly ok: false, readonly refusal: RunRefusal }

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

function parsed (bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
  } catch {
    return undefined
  }
}

async function checkDecoder (module: StandardModule, deps: ConformanceDeps): Promise<{ readonly report: ConformanceReport | undefined } | { readonly refusal: RunRefusal }> {
  const decoder = module.decoder
  if (decoder?.kind !== 'wasm') return { report: undefined }
  const wasm = await deps.files.read(decoder.file, MAX_DECODER_BYTES)
  if (wasm === undefined) return { refusal: fileMissing(deps.files.origin, decoder.file) }
  if (sha256(wasm) !== decoder.sha256) return { refusal: decoderFailed(decoder.file, 'is not the file the standard names: its hash is different') }
  const limits = checkWasmLimits(wasm)
  if (!limits.ok) return { refusal: decoderFailed(decoder.file, `cannot be run: ${limits.reason}`) }
  // The decoder host is the one step of a carried standard that starts a host: its vectors are the build's tests'.
  if (deps.carried === true) return { report: undefined }
  if (deps.decoders === undefined) return { refusal: decoderUnchecked(decoder.file) }
  const outcome = await deps.decoders.checkVectors(decoder, wasm)
  if (!outcome.ok) {
    const test = String(outcome.index + 1)
    const why = outcome.reason === 'mismatch' ? `gave other facts than the standard says in its test ${test}` : outcome.reason === 'invalid' ? `could not be run in its test ${test}` : 'could not be tested, because the decoder host is not available'
    return { refusal: decoderFailed(decoder.file, why) }
  }
  const count = decoder.vectors.length
  return { report: { passed: count, answered: count, ran: count, skipped: 0, failed: [] } }
}

/**
 * The module a `standard` declaration names: the file is in the bundle, hashes to the declaration's hash, validates, defines
 * the code the declaration names, and carries a decoder that passes its vectors when it is WebAssembly. A decoder's
 * passing vectors are the tests the install reports.
 */
export async function checkStandard (declaration: StandardIntegration, deps: ConformanceDeps): Promise<StandardCheck> {
  const bytes = await deps.files.read(declaration.module, MAX_MODULE_BYTES)
  if (bytes === undefined) return { ok: false, refusal: fileMissing(deps.files.origin, declaration.module) }
  if (sha256(bytes) !== declaration.hash) return { ok: false, refusal: moduleHash(declaration.module) }
  const result = validateModule(parsed(bytes))
  if (!result.ok) return { ok: false, refusal: moduleInvalid(declaration.module, result.errors[0] ?? 'it is not a module') }
  if (result.module.code !== declaration.code) return { ok: false, refusal: moduleWrongCode(declaration.module, result.module.code, declaration.code) }
  const decoded = await checkDecoder(result.module, deps)
  if ('refusal' in decoded) return { ok: false, refusal: decoded.refusal }
  return { ok: true, module: result.module, conformance: decoded.report }
}

const unavailable: ConformanceInvoke = async () => { throw Object.assign(new Error('unavailable'), { code: 'unavailable' }) }

/** A component's export answers one value, so a function that streams is one it cannot answer: no test of it can pass, and the person would be asked to add a provider the router can only ever skip. Reads the declaration and the module, and starts nothing. */
function streamingRefusal (declaration: Integration, name: string, code: string, deps: ConformanceDeps): RunRefusal | undefined {
  const module = deps.registry.lookup(code)
  const streaming = module === null || effectiveHosting(declaration) !== 'component' ? [] : streamingFunctions(module, deps.registry.groupsFor(code))
  return streaming[0] === undefined ? undefined : componentStreams(name, code, streaming[0])
}

/**
 * The vectors of every code the integration provides, run through the way it is reached, added together. Undefined for an
 * integration that provides no code or whose module this browser does not hold. A code given as a profile is held to the vectors
 * of the groups the profile covers. The first code with a failed vector refuses the install: the integration does not do what the
 * standard says. One the build carries runs none of them, and reports none.
 */
export async function checkProvides (declaration: Integration, name: string, deps: ConformanceDeps): Promise<{ readonly report: ConformanceReport | undefined } | { readonly refusal: RunRefusal }> {
  let total: ConformanceReport | undefined
  for (const code of providesOf(declaration)) {
    const module = deps.registry.lookup(code)
    if (module === null) continue
    const streams = streamingRefusal(declaration, name, code, deps)
    if (streams !== undefined) return { refusal: streams }
    // What the declaration and the standards alone say of one the build carries is held above; its vectors are the build's tests', and a vector its own arguments settle would count as a test of it.
    if (deps.carried === true) continue
    const invoke = deps.invokeFor?.(declaration, code)
    // A page or component cannot be reached in a build with no way to invoke it, so its vectors would blame the publisher.
    if (invoke === undefined && module.behaviour.vectors.length > 0 && ['page', 'worker', 'component'].includes(effectiveHosting(declaration) ?? '')) {
      return { refusal: { code: 'not-runnable', words: notRunnable(declaration.type).words } }
    }
    const covered = deps.registry.groupsFor(code)
    const groups = await deps.answeredGroups?.(declaration, code, covered) ?? covered
    const own = await runConformance(module, invoke ?? unavailable, { groups })
    const more = await deps.extraConformance?.(declaration, code, invoke ?? unavailable)
    const report = more === undefined ? own : addReports(own, more)
    if (report.failed.length > 0) {
      const detail = report.failed.map((failure) => `${failure.fn} ${failure.reason}`).join('; ')
      console.warn(`[integrations] ${name} failed its tests for ${code}: ${detail}`)
      return { refusal: conformanceFailed(name, code, report.failed.length, report.ran, detail) }
    }
    total = total === undefined ? report : addReports(total, report)
  }
  return { report: total }
}

export function addReports (a: ConformanceReport, b: ConformanceReport): ConformanceReport {
  return { passed: a.passed + b.passed, answered: a.answered + b.answered, ran: a.ran + b.ran, skipped: a.skipped + b.skipped, failed: [...a.failed, ...b.failed] }
}

/**
 * A node (a page or a component) or a data source that runs as a page, tested through its host: the host is started over the pinned
 * bundle with no grant (a page holds the network its declaration declares, and every socket it opens is refused until something is granted), the vectors of each code it provides go through its channel, and the host is ended before the
 * answer, whatever the answer is. One whose host cannot be ended is refused, since what it kept could not be cleared.
 */
export async function checkNode (declaration: PageIntegration, deps: ConformanceDeps): Promise<{ readonly report: ConformanceReport | undefined } | { readonly refusal: RunRefusal }> {
  const { name } = declaration
  // One the build carries starts no host.
  if (deps.carried === true) return await checkProvides(declaration, name, deps)
  if (deps.startNode === undefined) return { refusal: nodeUnchecked(name) }
  const started = await deps.startNode(declaration)
  if (!started.ok) return { refusal: nodeNotStarted(name, started.reason) }
  let checked: Awaited<ReturnType<typeof checkProvides>>
  try {
    checked = await checkProvides(declaration, name, { ...deps, invokeFor: (_integration, code) => started.invokeFor(code), answeredGroups: async (_integration, code, groups) => await started.answeredGroups?.(code, groups) ?? groups })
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

/**
 * The contracts a name resolver declares, held to what the declaration may claim and to what the person's node shows of each one. A
 * declaration that fails refuses the install, with the contract and the reason in words. A node that does not answer, or answers without
 * proof, within the deadline leaves them `unchecked`: they are installed, and the signing sheet checks them again each time. For one the build
 * carries no node is asked, and every contract is `unchecked`. Never writes.
 */
export async function checkNameContracts (declaration: NameResolutionIntegration, deps: ConformanceDeps): Promise<{ readonly unchecked: number } | { readonly refusal: RunRefusal }> {
  const { contracts, name } = declaration
  if (contracts === undefined) return { unchecked: 0 }
  const declared = checkNameCallContracts(contracts, declaration.namespaces, deps.claims ?? [], SUPPORTED_CHAINS)
  if (!declared.ok) return { refusal: contractDeclarationRefused(name, subjectOf(contracts, declared), declarationWhy(declared.reason, declared.by)) }
  // A declaration the build carries is not held to a node: at a first start none has a proven answer yet, and the signing sheet checks the contracts again each time. Nor is one
  // whose Crypto reads them: it reads them at each use.
  if (deps.carried === true || deps.onePath === true) return { unchecked: contracts.length }
  const reads = deps.chain === undefined ? [] : await readDeclared(contracts, deps.chain, deps.files.origin)
  let unchecked = 0
  for (const [at, entry] of contracts.entries()) {
    const verdict = deps.chain === undefined ? 'unread' : checkCode(entry, reads[at] ?? {})
    if (verdict === 'unread') unchecked += 1
    else if (verdict !== 'match') return { refusal: contractCodeRefused(name, subjectOf(contracts, { contract: at }), codeWhy(verdict)) }
  }
  if (unchecked > 0) console.warn(`[integrations] ${name}: ${String(unchecked)} of ${String(contracts.length)} declared contracts were installed unchecked, since the node gave no proven answer`)
  return { unchecked }
}
