// A whole install in memory: a site served from a stub network, the loader's own fetch and verify through a bundle store on disk,
// the real registry, grant store and code-grant ledger, and a question answered by a script. Shared by the runner's and the
// removal's tests.
import { createHash } from 'node:crypto'
import { rmSync } from 'node:fs'
import { vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import { fail } from '../../../broker/errors.js'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import type { CodeGrantLedgerOptions } from '../../../broker/grants/code-grant-ledger.js'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import type { BrokerUseMethods } from '../../../broker/use-contracts.js'
import type { Integration } from '../../../contracts/index.js'
import type { PairedNames } from '../../../integrations/package-name.js'
import type { ContentAddress } from '../../../broker/policy/pin.js'
import { createLoader } from '../../../loader/index.js'
import type { Loader } from '../../../loader/index.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from '../../../loader/tests/test-helpers.js'
import type { RouteSpec } from '../../../loader/tests/test-helpers.js'
import { DDOC_PATH } from '../../../loader/ddoc-declaration.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import type { FetchedJson } from '../../browsing/score-provider-client.js'
import type { SofteningAnswer } from '../../consent/score-softening.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createLiveRegistry } from '../../standards/live-registry.js'
import type { LiveRegistry } from '../../standards/live-registry.js'
import { ADD_TO_BROWSER } from '../install-prompt.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunDeps, InstallRunner } from '../install-runner.js'
import { bundlesNamedBy, createIntegrationBundles } from '../integration-bundles.js'
import type { IntegrationBundles } from '../integration-bundles.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { createPackageNames } from '../package-names.js'
import type { PackageNames } from '../package-names.js'
import type { NodeHosting } from '../node-hosting.js'
import { profile } from './support.js'

export { ORIGIN }

export const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(typeof bytes === 'string' ? utf8(bytes) : bytes).digest('hex')

export const SCORE_BASE = 'https://score.example'
const descriptor = { standard: 'orivon-web3-score/1', name: 'Score', bucketHexChars: 1 }
const bucket = (subject: string): unknown => ({ standard: 'orivon-web3-score/1', subject, bucket: '0', entries: [] })
const served = (body: unknown): FetchedJson => ({ kind: 'ok', body })

/** What a provider at `SCORE_BASE` answers when it is in the Web3 Score format. */
export const SCORE_FILES: Record<string, FetchedJson> = {
  [`${SCORE_BASE}/provider.json`]: served(descriptor),
  [`${SCORE_BASE}/website/0.json`]: served(bucket('website')),
  [`${SCORE_BASE}/operation/0.json`]: served(bucket('operation')),
  [`${SCORE_BASE}/connection/0.json`]: served(bucket('connection'))
}

export const scoreDeclaration = (over: Record<string, unknown> = {}): Integration =>
  ({ type: 'web3-score', id: 'score', name: 'Site score', address: SCORE_BASE, ...over }) as Integration

export const searchDeclaration = (over: Record<string, unknown> = {}): Integration =>
  ({ type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s', ...over }) as Integration

/** The code the site defines, the module file that defines it, and the declaration that names both. */
export const TRADE = `TRADE_0_1@${new URL(ORIGIN).hostname}`
export function tradeFile (code = 'TRADE_0_1'): string {
  const module = moduleJson()
  module.code = `${code}@${new URL(ORIGIN).hostname}`
  return JSON.stringify(module)
}
export const standardDeclaration = (file: string = tradeFile(), over: Record<string, unknown> = {}): Integration =>
  ({ type: 'standard', id: 'trade', name: 'Trade', code: TRADE, module: 'trade.json', hash: sha256(file), ...over }) as Integration

export interface Site {
  integrations: readonly Integration[]
  files: Record<string, string | Uint8Array>
  version: string
  /** The rest of the manifest: its `id`, `name` and `package`. */
  manifest?: Record<string, unknown>
}

/** Chooses what the question's script presses: the button, and the ids of the rows left switched on. */
export interface Script {
  press: number
  /** Rows left on; absent, every optional row stays on. */
  on?: (spec: QuestionSpec) => readonly string[]
}

export interface Rig {
  readonly userData: string
  readonly site: Site
  readonly routes: Record<string, RouteSpec>
  readonly integrations: IntegrationsService
  /** Which site holds which package name, kept in the profile as the browser keeps it. */
  readonly packageNames: PackageNames
  readonly bundles: IntegrationBundles
  readonly registry: LiveRegistry
  readonly ledger: CodeGrantLedger
  readonly use: BrokerUseMethods
  /** The broker an install writes the capability kinds of a principal through: the real one, with no network and no disk. */
  readonly broker: Broker
  readonly deps: InstallRunDeps
  readonly runner: InstallRunner
  readonly asked: QuestionSpec[]
  readonly script: Script
  /** Replaces what the site serves from now on. */
  serve: (site: Partial<Site>) => void
  /** What the provider fixtures answer; edit it before an install. */
  readonly providerFiles: Record<string, FetchedJson>
  /** Removes the profile folder. */
  dispose: () => void
}

const canonical = (origin: string): string => {
  if (origin.includes('#') || origin.startsWith('integration:') || origin.startsWith('internal:')) throw fail('internal', 'not an origin')
  return origin
}

/** A host whose page refuses every call as the standard says to refuse a bad argument, which is what an install test needs of a page it asks nothing else of. */
export const refusingNodes: NodeHosting = {
  start: async () => ({ ok: true, invokeFor: () => async () => { throw Object.assign(new Error('invalid'), { code: 'invalid' }) }, end: async () => undefined })
}

export const pressed = (response: number, chosen?: readonly string[]): QuestionResult =>
  ({ response, checkboxChecked: false, clicked: true, ...(chosen === undefined ? {} : { chosen }) })

export function createRig (over: { site?: Partial<Site>, /** The content address the site's manifest is read at, as a content-addressed origin would say it. */ content?: ContentAddress, privateSession?: boolean, userData?: string, paired?: PairedNames, decoders?: InstallRunDeps['decoders'], libraries?: InstallRunDeps['libraries'], chain?: InstallRunDeps['chain'], codeGrants?: Partial<CodeGrantLedgerOptions>, /** What the score shield says of the asker; the default is a plain Level 3 badge. */ softening?: SofteningAnswer } = {}): Rig {
  const userData = over.userData ?? profile()
  const routes: Record<string, RouteSpec> = {}
  const site: Site = { integrations: [], files: {}, version: '1.0.0', ...over.site }
  const serve = (next: Partial<Site>): void => {
    Object.assign(site, next)
    for (const key of Object.keys(routes)) delete routes[key]
    routes[MANIFEST_URL] = { body: utf8(manifestJson({ ...site.manifest, version: site.version, ...(Object.keys(site.files).length === 0 ? {} : { assets: Object.keys(site.files) }), integrations: site.integrations })) }
    routes[`${ORIGIN}/index.html`] = { body: utf8(`<!doctype html><title>${site.version}</title>`) }
    routes[`${ORIGIN}${DDOC_PATH}`] = { status: 404, body: utf8('') }
    for (const [path, body] of Object.entries(site.files)) routes[`${ORIGIN}/${path}`] = { body: typeof body === 'string' ? utf8(body) : body }
  }
  serve({})
  const fetch = stubFetch(routes)
  const plain = createLoader({ fetch, storage: memoryStorage(), now: () => 5, resolve: PUBLIC_RESOLVER })
  const { content } = over
  const reader: Loader = content === undefined ? plain : { ...plain, readManifest: async (url, boundMs) => { const read = await plain.readManifest(url, boundMs); return read.kind === 'app' ? { ...read, content } : read } }
  const integrations = createIntegrationsService({ userData, privateSession: over.privateSession ?? false, log: () => {} })
  const packageNames = createPackageNames({ userData, writable: over.privateSession !== true, ...(over.paired === undefined ? {} : { paired: over.paired }), log: () => {} })
  const bundles = createIntegrationBundles({ userData, fetch, resolve: PUBLIC_RESOLVER, now: () => 5, named: () => bundlesNamedBy(integrations.grants) })
  const registry = createLiveRegistry()
  const ledger = new CodeGrantLedger({ now: () => 1000, ...over.codeGrants })
  const use = createUseCapability({ ledger, standards: registry.view, now: () => 1000, canonical })
  const broker = createBroker(baseDeps())
  const asked: QuestionSpec[] = []
  const script: Script = { press: ADD_TO_BROWSER }
  const providerFiles: Record<string, FetchedJson> = { ...SCORE_FILES }
  const deps: InstallRunDeps = {
    loader: reader,
    integrations,
    packageNames,
    standards: { view: registry.view },
    softeningFor: async () => over.softening ?? { level: undefined, badge: { level: 3, by: 'Attila' } },
    now: () => 1234,
    bundles,
    registry,
    use,
    broker,
    provider: { isDevEthName: () => false, fetchJson: async (url) => providerFiles[url] ?? { kind: 'missing' } },
    ...(over.decoders === undefined ? {} : { decoders: over.decoders }),
    ...(over.libraries === undefined ? {} : { libraries: over.libraries }),
    ...(over.chain === undefined ? {} : { chain: over.chain }),
    ask: vi.fn(async (_caller, spec: QuestionSpec) => {
      asked.push(spec)
      const on = script.on === undefined ? spec.choices?.filter((choice) => choice.on === true || choice.fixed === true).map((choice) => choice.id) ?? [] : script.on(spec)
      return pressed(script.press, on)
    })
  }
  return {
    userData,
    site,
    routes,
    integrations,
    packageNames,
    bundles,
    registry,
    ledger,
    use,
    broker,
    deps,
    runner: createInstallRunner(deps),
    asked,
    script,
    serve,
    providerFiles,
    dispose: () => { rmSync(userData, { recursive: true, force: true }) }
  }
}
