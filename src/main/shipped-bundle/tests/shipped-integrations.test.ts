// What each integration the browser ships is made of and what its host is started from, written out once for the built-in web3:// integration and the built-in
// agent, and the way a build leaves a payload in the browser's code for those two and the pre-installed sites. A change to how the three are assembled, embedded or started
// has to leave every object here as it is.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { AGENT_DECLARATION, AGENT_DECLARATION_ID, AGENT_ORIGIN, AGENT_ROW_ID, AGENT_VERSION, BUILD_WORKER_PATH, agentManifest } from '../../../builtin-agent/declaration.js'
import { HOST_PAGE as AGENT_HOST_PAGE, PANEL_CSS, PANEL_PAGE } from '../../../builtin-agent/pages.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { resolveVerifiedBundle } from '../../../loader/serve/serve.js'
import { WEB3_DECLARATION, WEB3_DECLARATION_ID, WEB3_ETHSTORAGE_WORKER_PATH, WEB3_ORIGIN, WEB3_ROW_ID, WEB3_SCRIPT_PATH, WEB3_VERSION, web3Manifest } from '../../../packages/web3/integration/declaration.js'
import { HOST_PAGE as WEB3_HOST_PAGE } from '../../../packages/web3/integration/pages.js'
import { assembleWeb3 } from '../../../packages/web3/main/assemble.js'
import { WEB3_PRINCIPAL, builtinWeb3Spec } from '../../../packages/web3/main/host-spec.js'
import { assembleBundle } from '../../builtin-agent/assemble.js'
import { AGENT_PRINCIPAL, builtinAgentSpec } from '../../builtin-agent/host-spec.js'
import type { HostSource } from '../../integration-host/host-handler.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { builtinEnv } from '../../integrations/seed-builtins.js'
import { ORIGIN, builtIn, grantFor, seeded } from '../../integrations/tests/support.js'
import { assembleShipped } from '../assemble.js'
import type { EmbeddedBundle } from '../assemble.js'

const SOURCE: HostSource = { storage: {} as unknown as LoaderStorage, bundleHash: `sha256:${'a'.repeat(64)}` }
const FUNCTIONS: Readonly<Record<string, readonly string[]>> = { PROTOCOL_0_1: ['canonical', 'mount', 'read'] }
const functionsOf = (code: string): readonly string[] => FUNCTIONS[code] ?? []
const SERVER = 'rpc.mainnet.ethstorage.io:9545'

const rowsOf = (id: string): readonly IntegrationEntry[] => seeded(...describeBuiltins(builtinEnv()).filter((row) => row.id === id))
const withRow = (id: string, change: Partial<IntegrationEntry>): readonly IntegrationEntry[] => rowsOf(id).map((row) => ({ ...row, ...change }))
const withoutDeclaration = (id: string): readonly IntegrationEntry[] => rowsOf(id).map(({ declaration: _gone, ...rest }) => rest as IntegrationEntry)
const noRecord = { get: () => undefined } as never
const recordWith = (on: boolean): IntegrationGrant => grantFor(WEB3_DECLARATION, WEB3_ORIGIN, { grants: [{ id: 'protocol', risk: 6, optional: false, on: true }, { id: `net:${SERVER}`, risk: 5, optional: true, on }] })

const web3Spec = (entries: readonly IntegrationEntry[], who: Principal = WEB3_PRINCIPAL, record?: IntegrationGrant, source: () => HostSource = () => SOURCE, log: (message: string) => void = () => {}): ReturnType<typeof builtinWeb3Spec> =>
  builtinWeb3Spec({ entries: () => entries, grants: record === undefined ? noRecord : { get: (asked: string) => asked === record.principal ? record : undefined } as never }, who, functionsOf, source, log)
const agentSpec = (entries: readonly IntegrationEntry[], who: Principal = AGENT_PRINCIPAL, agentsOn = true, source: () => HostSource = () => SOURCE, log: (message: string) => void = () => {}): ReturnType<typeof builtinAgentSpec> =>
  builtinAgentSpec({ entries: () => entries, grants: noRecord }, who, agentsOn, source, log)

describe('the bundle of each integration the browser ships', () => {
  it('carries the web3:// page, its script, the worker and the manifest that declares it, at its own origin, pinned under the version it declares', async () => {
    const bundle = await assembleWeb3({ host: 'HOST', ethstorageWorker: 'WORKER' })
    expect(WEB3_ORIGIN).toBe('https://web3.orivon.invalid')
    expect(bundle.origin).toBe(WEB3_ORIGIN)
    expect(Object.keys(bundle.files).sort()).toEqual(['/ethstorage-worker.js', '/host.js', '/index.html', MANIFEST_PATH].sort())
    expect(bundle.files).toEqual({ '/index.html': WEB3_HOST_PAGE, [WEB3_SCRIPT_PATH]: 'HOST', [WEB3_ETHSTORAGE_WORKER_PATH]: 'WORKER', [MANIFEST_PATH]: web3Manifest(['index.html', 'host.js', 'ethstorage-worker.js']) })
    expect(bundle.pin).toMatchObject({ schema: 1, origin: WEB3_ORIGIN, bundleHash: bundle.bundleHash, version: WEB3_VERSION })
    expect(bundle.pin.assets.map((asset) => asset.path).sort()).toEqual(Object.keys(bundle.files).sort())
    expect(bundle).toEqual(await assembleShipped({ origin: WEB3_ORIGIN, version: WEB3_VERSION, pages: { '/index.html': WEB3_HOST_PAGE, [WEB3_SCRIPT_PATH]: 'HOST', [WEB3_ETHSTORAGE_WORKER_PATH]: 'WORKER' }, manifest: web3Manifest }))
  })

  it('carries the agent\'s page, panel, scripts, build worker and the manifest that declares it, at its own origin, pinned under the version it declares', async () => {
    const bundle = await assembleBundle({ host: 'HOST', panel: 'PANEL', worker: 'WORKER' })
    expect(AGENT_ORIGIN).toBe('https://agent.orivon.invalid')
    expect(bundle.origin).toBe(AGENT_ORIGIN)
    expect(Object.keys(bundle.files).sort()).toEqual(['/build-worker.js', '/host.js', '/index.html', '/panel.css', '/panel.html', '/panel.js', MANIFEST_PATH].sort())
    expect(bundle.files).toEqual({
      '/index.html': AGENT_HOST_PAGE,
      '/panel.html': PANEL_PAGE,
      '/panel.css': PANEL_CSS,
      '/host.js': 'HOST',
      '/panel.js': 'PANEL',
      [BUILD_WORKER_PATH]: 'WORKER',
      [MANIFEST_PATH]: agentManifest(['index.html', 'panel.html', 'panel.css', 'host.js', 'panel.js', 'build-worker.js'])
    })
    expect(bundle.pin).toMatchObject({ schema: 1, origin: AGENT_ORIGIN, bundleHash: bundle.bundleHash, version: AGENT_VERSION })
    expect(bundle.pin.assets.map((asset) => asset.path).sort()).toEqual(Object.keys(bundle.files).sort())
    expect(bundle).toEqual(await assembleShipped({
      origin: AGENT_ORIGIN,
      version: AGENT_VERSION,
      pages: { '/index.html': AGENT_HOST_PAGE, '/panel.html': PANEL_PAGE, '/panel.css': PANEL_CSS, '/host.js': 'HOST', '/panel.js': 'PANEL', [BUILD_WORKER_PATH]: 'WORKER' },
      manifest: agentManifest
    }))
  })

  it('is pinned under a different hash for each integration and each set of scripts', async () => {
    const hashes = [
      (await assembleWeb3({ host: 'HOST', ethstorageWorker: 'WORKER' })).bundleHash,
      (await assembleWeb3({ host: 'OTHER', ethstorageWorker: 'WORKER' })).bundleHash,
      (await assembleBundle({ host: 'HOST', panel: 'PANEL', worker: 'WORKER' })).bundleHash
    ]
    expect(new Set(hashes).size).toBe(3)
  })
})

describe('the way a build leaves a payload in the browser\'s code', () => {
  beforeEach(() => { vi.resetModules() })
  afterEach(() => { vi.unstubAllGlobals() })

  const bundle = async (): Promise<EmbeddedBundle> => await assembleWeb3({ host: 'HOST', ethstorageWorker: 'WORKER' })

  it('hands back the web3:// bundle and its hash when the build embedded one, and throws, or knows no hash, when it did not or left what is no bundle', async () => {
    const { embeddedWeb3Bundle, embeddedWeb3BundleHash } = await import('../../../packages/web3/main/embedded.js')
    expect(() => embeddedWeb3Bundle()).toThrow(new Error('this build carries no files for web3://'))
    expect(embeddedWeb3BundleHash()).toBeUndefined()
    vi.stubGlobal('__ORIVON_BUILTIN_WEB3_BUNDLE__', 'not json')
    expect(() => embeddedWeb3Bundle()).toThrow(new Error('this build carries no files for web3://'))
    expect(embeddedWeb3BundleHash()).toBeUndefined()
    const made = await bundle()
    vi.stubGlobal('__ORIVON_BUILTIN_WEB3_BUNDLE__', JSON.stringify(made))
    expect(embeddedWeb3Bundle()).toEqual(made)
    expect(embeddedWeb3BundleHash()).toBe(made.bundleHash)
  })

  it('hands back the agent\'s bundle and its hash when the build embedded one, and throws, or knows no hash, when it did not or left what is no bundle', async () => {
    const { embeddedBundle, embeddedBundleHash } = await import('../../builtin-agent/embedded.js')
    expect(() => embeddedBundle()).toThrow(new Error('this build carries no files for the built-in agent'))
    expect(embeddedBundleHash()).toBeUndefined()
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE__', '{')
    expect(() => embeddedBundle()).toThrow(new Error('this build carries no files for the built-in agent'))
    expect(embeddedBundleHash()).toBeUndefined()
    const made = await assembleBundle({ host: 'HOST', panel: 'PANEL', worker: 'WORKER' })
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE__', JSON.stringify(made))
    expect(embeddedBundle()).toEqual(made)
    expect(embeddedBundleHash()).toBe(made.bundleHash)
  })

  it('hands back the pre-installed snapshots as the build left them, and none when it left none or what is no list', async () => {
    const { embeddedSnapshots } = await import('../../preinstalled/embedded.js')
    expect(embeddedSnapshots()).toEqual([])
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', 'not json')
    expect(embeddedSnapshots()).toEqual([])
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', '{"origin":"https://a.example"}')
    expect(embeddedSnapshots()).toEqual([])
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', JSON.stringify([{ origin: 'https://a.example' }, { origin: 'https://b.example' }]))
    expect(embeddedSnapshots()).toEqual([{ origin: 'https://a.example' }, { origin: 'https://b.example' }])
  })

  it('serves the files of each shipped integration from its embedded bundle, read once, and throws while the build carries none', async () => {
    const web3 = await import('../../../packages/web3/main/host-spec.js')
    const agent = await import('../../builtin-agent/host-spec.js')
    expect(() => web3.web3HostSource()).toThrow(new Error('this build carries no files for web3://'))
    expect(() => agent.builtinHostSource()).toThrow(new Error('this build carries no files for the built-in agent'))
    const made = await bundle()
    const madeAgent = await assembleBundle({ host: 'HOST', panel: 'PANEL', worker: 'WORKER' })
    vi.stubGlobal('__ORIVON_BUILTIN_WEB3_BUNDLE__', JSON.stringify(made))
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE__', JSON.stringify(madeAgent))
    const first = web3.web3HostSource()
    expect(first.bundleHash).toBe(made.bundleHash)
    expect(web3.web3HostSource()).toBe(first)
    expect((await resolveVerifiedBundle(first.storage, WEB3_ORIGIN)).ok).toBe(true)
    const firstAgent = agent.builtinHostSource()
    expect(firstAgent.bundleHash).toBe(madeAgent.bundleHash)
    expect(agent.builtinHostSource()).toBe(firstAgent)
    expect((await resolveVerifiedBundle(firstAgent.storage, AGENT_ORIGIN)).ok).toBe(true)
  })
})

describe('the host of each integration the browser ships', () => {
  it('is held by the principal of its own origin and declaration', () => {
    expect(WEB3_PRINCIPAL).toBe(integrationPrincipal(WEB3_ORIGIN, WEB3_DECLARATION_ID))
    expect(AGENT_PRINCIPAL).toBe(integrationPrincipal(AGENT_ORIGIN, AGENT_DECLARATION_ID))
    expect(WEB3_PRINCIPAL).not.toBe(AGENT_PRINCIPAL)
  })

  it('starts the web3:// host as a hidden page at its own origin that answers the protocol code, with no network until the person turns EthStorage\'s server on', () => {
    const rest = { principal: WEB3_PRINCIPAL, origin: WEB3_ORIGIN, declarationId: WEB3_DECLARATION_ID, kind: 'installed', allowedInPrivate: true, background: false, provides: FUNCTIONS, tunnel: false, entryUrl: `${WEB3_ORIGIN}/index.html`, source: SOURCE }
    expect(web3Spec(rowsOf(WEB3_ROW_ID))).toEqual({ ...rest, egress: false, reach: 'none' })
    expect(web3Spec(rowsOf(WEB3_ROW_ID), WEB3_PRINCIPAL, recordWith(false))).toEqual({ ...rest, egress: false, reach: 'none' })
    expect(web3Spec(rowsOf(WEB3_ROW_ID), WEB3_PRINCIPAL, recordWith(true))).toEqual({ ...rest, egress: true, reach: `servers:${SERVER}`, servers: [SERVER] })
  })

  it('starts the agent\'s host as a hidden page at its own origin that answers nothing, has no network, and may be asked for by the person only while AI agents are on', () => {
    expect(agentSpec(rowsOf(AGENT_ROW_ID))).toEqual({
      principal: AGENT_PRINCIPAL,
      origin: AGENT_ORIGIN,
      declarationId: AGENT_DECLARATION_ID,
      kind: 'installed',
      allowedInPrivate: false,
      background: false,
      egress: false,
      reach: 'none',
      provides: {},
      tunnel: false,
      agent: true,
      entryUrl: `${AGENT_ORIGIN}/index.html`,
      source: SOURCE
    })
    expect(agentSpec(rowsOf(AGENT_ROW_ID), AGENT_PRINCIPAL, false)).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { privateWindows: true }))).toMatchObject({ allowedInPrivate: true })
  })

  it('starts no host for a principal that is not its own, a row that is off, one at another origin, one without its declaration or of another type, or one that holds no principal', () => {
    const other = ['integration:https://site.example#web3', 'integration:https://site.example#agent', 'site:https://web3.orivon.invalid', 'site:https://agent.orivon.invalid', 'internal:browser'] as Principal[]
    for (const who of other) {
      expect(web3Spec(rowsOf(WEB3_ROW_ID), who), who).toBeNull()
      expect(agentSpec(rowsOf(AGENT_ROW_ID), who), who).toBeNull()
    }
    expect(web3Spec(rowsOf(AGENT_ROW_ID))).toBeNull()
    expect(agentSpec(rowsOf(WEB3_ROW_ID))).toBeNull()
    expect(web3Spec(withRow(WEB3_ROW_ID, { state: 'off' }))).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { state: 'off' }))).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { state: 'idle' }))).toBeNull()
    expect(web3Spec(withRow(WEB3_ROW_ID, { origin: ORIGIN }))).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { origin: ORIGIN }))).toBeNull()
    expect(web3Spec(withoutDeclaration(WEB3_ROW_ID))).toBeNull()
    expect(agentSpec(withoutDeclaration(AGENT_ROW_ID))).toBeNull()
    expect(web3Spec(withRow(WEB3_ROW_ID, { declaration: AGENT_DECLARATION }))).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { declaration: WEB3_DECLARATION }))).toBeNull()
    expect(web3Spec(seeded(builtIn('web3', 'protocol', 'web3')))).toBeNull()
    expect(agentSpec(seeded(builtIn('orivon-agent', 'ai-agent', 'ai-agent')))).toBeNull()
  })

  it('starts no host, and says so under its own name, when the build carries no files for it', () => {
    const logged: string[] = []
    const failing = (): HostSource => { throw new Error('no files') }
    expect(web3Spec(rowsOf(WEB3_ROW_ID), WEB3_PRINCIPAL, undefined, failing, (message) => logged.push(message))).toBeNull()
    expect(agentSpec(rowsOf(AGENT_ROW_ID), AGENT_PRINCIPAL, true, failing, (message) => logged.push(message))).toBeNull()
    expect(logged).toEqual(['[builtin-web3] its host cannot start: Error: no files', '[builtin-agent] its host cannot start: Error: no files'])
  })
})
