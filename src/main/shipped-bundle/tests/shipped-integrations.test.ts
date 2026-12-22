// What the integration the browser ships as its own is made of and what its host is started from, written out once for the built-in agent, and the way a build
// leaves a payload in the browser's code for it and for the pre-installed sites. A change to how they are assembled, embedded or started has to leave every object here as it is.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { AGENT_DECLARATION_ID, AGENT_ORIGIN, AGENT_ROW_ID, AGENT_VERSION, BUILD_WORKER_PATH, agentManifest } from '../../../packages/agent/integration/declaration.js'
import { HOST_PAGE as AGENT_HOST_PAGE, PANEL_CSS, PANEL_PAGE } from '../../../packages/agent/integration/pages.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { resolveVerifiedBundle } from '../../../loader/serve/serve.js'
import { assembleBundle } from '../../builtin-agent/assemble.js'
import { AGENT_PRINCIPAL, builtinAgentSpec } from '../../builtin-agent/host-spec.js'
import type { HostSource } from '../../integration-host/host-handler.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { builtinEnv } from '../../integrations/seed-builtins.js'
import { ORIGIN, builtIn, nodeDeclaration, seeded } from '../../integrations/tests/support.js'
import { assembleShipped } from '../assemble.js'

const HASH_APART = `sha256:${'e'.repeat(64)}`
const SOURCE: HostSource = { storage: {} as unknown as LoaderStorage, bundleHash: `sha256:${'a'.repeat(64)}` }

const rowsOf = (id: string): readonly IntegrationEntry[] => seeded(...describeBuiltins(builtinEnv()).filter((row) => row.id === id))
const withRow = (id: string, change: Partial<IntegrationEntry>): readonly IntegrationEntry[] => rowsOf(id).map((row) => ({ ...row, ...change }))
const withoutDeclaration = (id: string): readonly IntegrationEntry[] => rowsOf(id).map(({ declaration: _gone, ...rest }) => rest as IntegrationEntry)
const noRecord = { get: () => undefined } as never

const agentSpec = (entries: readonly IntegrationEntry[], who: Principal = AGENT_PRINCIPAL, agentsOn = true, source: () => HostSource = () => SOURCE, log: (message: string) => void = () => {}): ReturnType<typeof builtinAgentSpec> =>
  builtinAgentSpec({ entries: () => entries, grants: noRecord }, who, agentsOn, source, log)

describe('the bundle of each integration the browser ships', () => {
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
    expect(bundle.pin).toMatchObject({ schema: 2, origin: AGENT_ORIGIN, bundleHash: bundle.bundleHash, version: AGENT_VERSION })
    expect(bundle.pin.assets.map((asset) => asset.path).sort()).toEqual(Object.keys(bundle.files).sort())
    expect(bundle).toEqual(await assembleShipped({
      origin: AGENT_ORIGIN,
      version: AGENT_VERSION,
      pages: { '/index.html': AGENT_HOST_PAGE, '/panel.html': PANEL_PAGE, '/panel.css': PANEL_CSS, '/host.js': 'HOST', '/panel.js': 'PANEL', [BUILD_WORKER_PATH]: 'WORKER' },
      manifest: agentManifest
    }))
  })

  it('is pinned under a different hash for each set of scripts', async () => {
    const hashes = [
      (await assembleBundle({ host: 'HOST', panel: 'PANEL', worker: 'WORKER' })).bundleHash,
      (await assembleBundle({ host: 'OTHER', panel: 'PANEL', worker: 'WORKER' })).bundleHash
    ]
    expect(new Set(hashes).size).toBe(2)
  })
})

describe('the way a build leaves a payload in the browser\'s code', () => {
  beforeEach(() => { vi.resetModules() })
  afterEach(() => { vi.unstubAllGlobals() })

  it('hands back the agent\'s bundle and its hash when the build embedded one, and throws, or knows no hash, when it did not or left what is no bundle', async () => {
    const { embeddedBundle, embeddedBundleHash } = await import('../../builtin-agent/embedded.js')
    expect(() => embeddedBundle()).toThrow(new Error('this build carries no files for the built-in agent'))
    expect(embeddedBundleHash()).toBeUndefined()
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE__', '{')
    expect(() => embeddedBundle()).toThrow(new Error('this build carries no files for the built-in agent'))
    expect(embeddedBundleHash()).toBeUndefined()
    const made = await assembleBundle({ host: 'HOST', panel: 'PANEL', worker: 'WORKER' })
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE__', JSON.stringify(made))
    // A bundle with no hash carried apart has nothing to be served under.
    expect(() => embeddedBundle()).toThrow(new Error('this build carries no files for the built-in agent'))
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE_HASH__', made.bundleHash)
    expect(embeddedBundle()).toEqual(made)
    expect(embeddedBundleHash()).toBe(made.bundleHash)
  })

  it('hands back the pre-installed packets as the build left them, and none when it left none or what is no list', async () => {
    const { embeddedPackets } = await import('../../preinstalled/embedded.js')
    expect(embeddedPackets()).toEqual([])
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', 'not json')
    expect(embeddedPackets()).toEqual([])
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', '{"store":"site-a"}')
    expect(embeddedPackets()).toEqual([])
    const feed = { type: 'search', id: 'feed', name: 'A feed', url: 'https://feed.example/?q=%s' }
    const list = [{ store: 'site-a', bundleHash: `sha256:${'a'.repeat(64)}`, namespaces: ['.eth'], look: { names: ['Site A', 'A feed'], marks: ['sha256:ff'], words: ['acme'] }, declarations: [feed], info: { summary: 'Site A.', gui: 'a.html' } }, { store: 'b', bundleHash: `sha256:${'b'.repeat(64)}`, namespaces: [], look: { names: [], marks: [], words: [] }, declarations: [] }]
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', JSON.stringify(list))
    expect(embeddedPackets()).toEqual(list)
    // An entry that lists no namespaces, or something that is no list, declares none; a name that is no text is left out.
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', JSON.stringify([{ store: 'c', bundleHash: 'x' }, { store: 'd', bundleHash: 'y', namespaces: '.eth' }, { store: 'e', bundleHash: 'z', namespaces: ['.eth', 7] }]))
    expect(embeddedPackets().map((each) => each.namespaces)).toEqual([[], [], ['.eth']])
    // The same for the look: an entry that holds none, or lists that are no lists, holds nothing; a name or a digest that is no text is left out.
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', JSON.stringify([{ store: 'c', bundleHash: 'x' }, { store: 'd', bundleHash: 'y', look: 'Acme' }, { store: 'e', bundleHash: 'z', look: { names: ['Acme', 7], marks: 'sha256:aa', words: ['acme', null] } }]))
    expect(embeddedPackets().map((each) => each.look)).toEqual([{ names: [], marks: [], words: [] }, { names: [], marks: [], words: [] }, { names: ['Acme'], marks: [], words: ['acme'] }])
    // The same for the declarations and the `package` block: an entry that holds none, or what is no list or no block, declares nothing and has no block; an item with no type or id, and a member that is no text, are left out.
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', JSON.stringify([{ store: 'c', bundleHash: 'x' }, { store: 'd', bundleHash: 'y', declarations: 'feed', info: 'Acme' }, { store: 'e', bundleHash: 'z', declarations: [feed, 7, { id: 'no-type' }, { type: 'search' }], info: { summary: 'Acme.', gui: 7, picture: ['x'] } }, { store: 'f', bundleHash: 'w', info: [1] }]))
    expect(embeddedPackets().map((each) => [each.declarations, each.info])).toEqual([[[], undefined], [[], undefined], [[feed], { summary: 'Acme.' }], [[], undefined]])
  })

  it('knows the hash without reading the bundle: the row of a start is described with no parse of it', async () => {
    const read = vi.fn(() => { throw new Error('the payload was read') })
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE_HASH__', HASH_APART)
    Object.defineProperty(globalThis, '__ORIVON_BUILTIN_AGENT_BUNDLE__', { configurable: true, get: read })
    try {
      const { describeBuiltins: describeRows } = await import('../../integrations/builtins/index.js')
      const { builtinEnv: envOf } = await import('../../integrations/seed-builtins.js')
      expect(describeRows(envOf()).find((row) => row.id === AGENT_ROW_ID)?.hosted?.bundleHash).toBe(HASH_APART)
      expect(read).not.toHaveBeenCalled()
    } finally {
      delete (globalThis as Record<string, unknown>)['__ORIVON_BUILTIN_AGENT_BUNDLE__']
    }
  })

  it('refuses, where the bundle is served, files that do not hash to the hash carried apart', async () => {
    const agent = await import('../../builtin-agent/host-spec.js')
    const { createHostHandler } = await import('../../integration-host/host-handler.js')
    const made = await assembleBundle({ host: 'HOST', panel: 'PANEL', worker: 'WORKER' })
    const other = await assembleBundle({ host: 'OTHER', panel: 'PANEL', worker: 'WORKER' })
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE__', JSON.stringify(made))
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE_HASH__', other.bundleHash)
    const handler = await createHostHandler(agent.builtinHostSource(), AGENT_ORIGIN)
    const response = await handler(new Request(`${AGENT_ORIGIN}/index.html`))
    expect(response.status).toBe(404)
    expect(await response.text()).toContain('not the ones that were accepted')
  })

  it('reads a bundle the build left in a file when it is first asked for, and refuses a file that is missing or changed, noting it once', async () => {
    const { embeddedBundleReader } = await import('../embedded.js')
    const { EMBEDDED_DIR, storedPayload } = await import('../stored-payload.js')
    const made = await assembleBundle({ host: 'HOST', panel: 'PANEL', worker: 'WORKER' })
    const json = JSON.stringify(made)
    const dir = await mkdtemp(join(tmpdir(), 'orivon-embedded-'))
    const path = `${EMBEDDED_DIR}/builtin-agent.json`
    const reader = embeddedBundleReader(() => storedPayload(path, json), () => made.bundleHash, 'no files', dir)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(reader.hash()).toBe(made.bundleHash)
      expect(() => reader.bundle()).toThrow(new Error('no files'))
      expect(warned).toHaveBeenCalledTimes(1)
      await mkdir(join(dir, EMBEDDED_DIR))
      await writeFile(join(dir, path), json)
      expect(reader.bundle()).toEqual(made)
      await writeFile(join(dir, path), json.replace('HOST', 'HOSt'))
      expect(() => reader.bundle()).toThrow(new Error('no files'))
      expect(warned).toHaveBeenCalledTimes(1)
    } finally {
      warned.mockRestore()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('serves the files of the shipped integration from its embedded bundle, read once, and throws while the build carries none', async () => {
    const agent = await import('../../builtin-agent/host-spec.js')
    expect(() => agent.builtinHostSource()).toThrow(new Error('this build carries no files for the built-in agent'))
    const madeAgent = await assembleBundle({ host: 'HOST', panel: 'PANEL', worker: 'WORKER' })
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE__', JSON.stringify(madeAgent))
    vi.stubGlobal('__ORIVON_BUILTIN_AGENT_BUNDLE_HASH__', madeAgent.bundleHash)
    const firstAgent = agent.builtinHostSource()
    expect(firstAgent.bundleHash).toBe(madeAgent.bundleHash)
    expect(agent.builtinHostSource()).toBe(firstAgent)
    expect((await resolveVerifiedBundle(firstAgent.storage, AGENT_ORIGIN)).ok).toBe(true)
  })
})

describe('the host of the integration the browser ships', () => {
  it('is held by the principal of its own origin and declaration', () => {
    expect(AGENT_PRINCIPAL).toBe(integrationPrincipal(AGENT_ORIGIN, AGENT_DECLARATION_ID))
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
      provides: {},
      tunnel: false,
      agent: true,
      idleMs: 600_000,
      entryUrl: `${AGENT_ORIGIN}/index.html`,
      source: SOURCE
    })
    expect(agentSpec(rowsOf(AGENT_ROW_ID), AGENT_PRINCIPAL, false)).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { privateWindows: true }))).toMatchObject({ allowedInPrivate: true })
  })

  it('starts no host for a principal that is not its own, a row that is off, one at another origin, one without its declaration or of another type, or one that holds no principal', () => {
    const other = ['integration:https://site.example#agent', 'site:https://agent.orivon.invalid', 'internal:browser'] as Principal[]
    for (const who of other) expect(agentSpec(rowsOf(AGENT_ROW_ID), who), who).toBeNull()
    expect(agentSpec(rowsOf('builtin:helios'))).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { state: 'off' }))).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { state: 'idle' }))).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { origin: ORIGIN }))).toBeNull()
    expect(agentSpec(withoutDeclaration(AGENT_ROW_ID))).toBeNull()
    expect(agentSpec(withRow(AGENT_ROW_ID, { declaration: nodeDeclaration('node', ['ETH_NET_0_1']) }))).toBeNull()
    expect(agentSpec(seeded(builtIn('orivon-agent', 'ai-agent', 'ai-agent')))).toBeNull()
  })

  it('starts no host, and says so under its own name, when the build carries no files for it', () => {
    const logged: string[] = []
    const failing = (): HostSource => { throw new Error('no files') }
    expect(agentSpec(rowsOf(AGENT_ROW_ID), AGENT_PRINCIPAL, true, failing, (message) => logged.push(message))).toBeNull()
    expect(logged).toEqual(['[builtin-agent] its host cannot start: Error: no files'])
  })
})
