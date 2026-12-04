// The committed logic component's site (test/apps/integrations/component-logic/) against the checks an install makes of it.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { componentLogicFiles, componentLogicIntegrations, componentLogicSiteFiles } from '../../../../test/apps/integrations/component-logic/site.mjs'
import type { Integration } from '../../../contracts/index.js'
import { readIntegrations } from '../../../loader/manifest/integrations.js'
import { validateModule } from '../../../standards/validate-module.js'
import { checkComponent } from '../component-checks.js'
import type { BundleFiles } from '../conformance-at-install.js'
import { checkStandard } from '../conformance-at-install.js'
import { checkDeclaration } from '../install-plan.js'
import { manifestRead, planDeps, standardsWith } from './plan-support.js'
import { buildInstallPlan } from '../install-plan.js'
import type { StandardModule } from '../../../standards/module-format.js'

const FILES = join(import.meta.dirname, '..', '..', '..', '..', 'test', 'apps', 'integrations', 'component-logic', 'files')

const ORIGIN = 'https://component-logic.eth'
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const site = componentLogicSiteFiles()
const declarations = componentLogicIntegrations() as unknown as Integration[]
const [standard, calc] = declarations as [Integration, Integration]
const bundle = (origin = ORIGIN): BundleFiles => ({ origin, read: async (path) => componentLogicFiles()[path.replace(/^\//, '')] })
const context = (origin: string): Parameters<typeof checkDeclaration>[1] => ({ origin, entries: [], standards: standardsWith([]), revocationFor: () => undefined, skipRunnableGate: true })

describe('the logic component\'s site', () => {
  it('is a manifest this build reads, with a standard and a component that provides it', () => {
    const manifest = JSON.parse(site['.well-known/orivon.json'] as string) as { integrations: unknown[] }
    expect(readIntegrations(manifest as unknown as Record<string, unknown>).ignored).toEqual([])
    expect(declarations.map((declaration) => declaration.type)).toEqual(['standard', 'crypto'])
    expect(calc).toMatchObject({ hosting: 'component', codes: ['CALC_0_1@component-logic.eth'], module: 'logic/component-logic.wasm' })
  })

  it('lists every file it ships as an asset, so an install fetches the glue and each core module beside the module', () => {
    const manifest = JSON.parse(site['.well-known/orivon.json'] as string) as { assets: string[] }
    expect(manifest.assets.sort()).toEqual([...Object.keys(componentLogicFiles()), 'app.js'].sort())
    expect(manifest.assets).toEqual(expect.arrayContaining(['logic/component-logic.wasm', 'logic/component-logic.p2/component-logic.js', 'logic/component-logic.p2/component-logic.core.wasm']))
  })

  it('states the hashes of the bytes it ships', () => {
    expect((calc as { hash: string }).hash).toBe(sha256(readFileSync(join(FILES, 'logic', 'component-logic.wasm'))))
    expect((standard as { hash: string }).hash).toBe(sha256(readFileSync(join(FILES, 'standards', 'calc-0-1.json'))))
  })

  it('lists in BUILD.md the SHA-256 of every file it ships under logic/ and standards/', () => {
    const build = readFileSync(join(FILES, '..', 'BUILD.md'), 'utf8')
    const listed = Object.fromEntries([...build.matchAll(/^\| `([^`]+)`[^|]*\| `([0-9a-f]{64})` \|$/gm)].map((row) => [row[1], row[2]]))
    const shipped = Object.entries(componentLogicFiles()).map(([path, bytes]) => [path, sha256(bytes)])
    expect(Object.fromEntries(shipped)).toEqual(listed)
  })

  it('defines a crypto standard whose every function has no effect, and names each function the component implements', () => {
    const result = validateModule(JSON.parse(readFileSync(join(FILES, 'standards', 'calc-0-1.json'), 'utf8')))
    if (!result.ok) throw new Error(result.errors.join('; '))
    expect(result.module).toMatchObject({ code: 'CALC_0_1@component-logic.eth', kind: 'crypto' })
    expect(Object.keys(result.module.functions).sort()).toEqual(['add', 'describe', 'divide', 'multiply', 'relay', 'reverse', 'spin', 'sum'])
    expect(Object.values(result.module.functions).map((fn) => fn.effect)).toEqual(Array(8).fill('none'))
  })

  it('passes the checks an install makes: the standard is the file it names, and the component is a socketless reactor', async () => {
    const checked = await checkStandard(standard as never, { files: bundle(), registry: standardsWith([]).view })
    expect(checked.ok).toBe(true)
    expect(await checkComponent(calc, bundle())).toBeUndefined()
  })

  it('has its standard accepted from its own .eth name and refused from any other', () => {
    expect(checkDeclaration(standard, context(ORIGIN))).toEqual([])
    for (const other of ['https://other.eth', 'https://component-logic.example', 'https://sub.component-logic.eth']) {
      expect(checkDeclaration(standard, context(other)).map((refusal) => refusal.code)).toContain('foreign-definer')
    }
  })

  it('plans the component with its module and its glue as the files it needs at run time', async () => {
    const result = await buildInstallPlan(planDeps(manifestRead(declarations, ORIGIN)).deps, { hintedUrl: ORIGIN })
    if (!result.ok) throw new Error(result.refusal.words)
    const component = result.plan.items.find((item) => item.declaration.id === 'calc')
    expect(component?.files).toEqual(['logic/component-logic.wasm', 'logic/component-logic.p2/component-logic.js'])
    expect(result.plan.needsBundle).toBe(true)
  })
})

describe('the logic component\'s site with the page that answers a text', () => {
  const ECHO = 'ECHO_0_1@component-logic.eth'
  const RELAY = 'RELAY_0_1@component-logic.eth'
  const withEcho = componentLogicIntegrations({ echo: true }) as unknown as Integration[]
  const echoSite = componentLogicSiteFiles({ echo: true })
  const byId = (id: string): Integration => withEcho.find((declaration) => declaration.id === id) ?? (() => { throw new Error(`no declaration ${id}`) })()
  const moduleOf = (path: string): StandardModule => {
    const result = validateModule(JSON.parse(readFileSync(join(FILES, path), 'utf8')))
    if (!result.ok) throw new Error(result.errors.join('; '))
    return result.module
  }
  const modules = [moduleOf('standards/echo-0-1.json'), moduleOf('standards/relay-0-1.json'), moduleOf('standards/calc-0-1.json')]
  const sitesOwn = { ...context(ORIGIN), standards: standardsWith(modules) }

  it('adds nothing to the site unless asked: the default declarations are the standard and the crypto component', () => {
    expect(declarations.map((declaration) => declaration.id)).toEqual(['calc-standard', 'calc'])
    expect(withEcho.map((declaration) => declaration.id)).toEqual(['calc-standard', 'calc', 'echo-standard', 'relay-standard', 'echo', 'relay'])
  })

  it('is a manifest this build reads, and lists the page it adds among its assets', () => {
    const manifest = JSON.parse(echoSite['.well-known/orivon.json'] as string) as { integrations: unknown[], assets: string[] }
    expect(readIntegrations(manifest as unknown as Record<string, unknown>).ignored).toEqual([])
    expect(manifest.assets).toEqual(expect.arrayContaining(['echo.html', 'echo.js', 'standards/echo-0-1.json', 'standards/relay-0-1.json']))
  })

  it('states the hashes of the two standards it adds, and defines each for a network node', () => {
    for (const [id, path, code] of [['echo-standard', 'standards/echo-0-1.json', ECHO], ['relay-standard', 'standards/relay-0-1.json', RELAY]] as const) {
      expect((byId(id) as { hash: string }).hash).toBe(sha256(readFileSync(join(FILES, path))))
      expect(moduleOf(path)).toMatchObject({ code, kind: 'network-node' })
    }
    expect(Object.keys(moduleOf('standards/echo-0-1.json').functions)).toEqual(['echo'])
    expect(Object.keys(moduleOf('standards/relay-0-1.json').functions)).toEqual(['relay'])
  })

  it('declares the same component module as the crypto integration, as a network node that uses the code the page provides', () => {
    expect(byId('relay')).toMatchObject({ type: 'network-node', hosting: 'component', codes: [RELAY], module: 'logic/component-logic.wasm', hash: (calc as { hash: string }).hash, uses: [{ code: ECHO }] })
    expect(byId('echo')).toMatchObject({ type: 'network-node', codes: [ECHO], entry: 'echo.html' })
  })

  it('lets the network node ask the site\'s own code, which no crypto integration may: the reach rule is the same for both', async () => {
    expect(checkDeclaration(byId('relay'), sitesOwn)).toEqual([])
    expect(checkDeclaration(byId('echo'), sitesOwn)).toEqual([])
    const asCrypto = { ...calc, uses: [{ code: ECHO, why: 'The relay asks it.' }] } as unknown as Integration
    expect(checkDeclaration(asCrypto, sitesOwn).map((refusal) => refusal.code)).toEqual(['not-orivons-code'])
  })

  it('has a component whose glue names no socket, so it passes with or without a declared socket kind', async () => {
    expect(await checkComponent(byId('relay'), bundle())).toBeUndefined()
    expect(await checkComponent({ ...byId('relay'), capabilities: { net: { https: { connect: ['relay.example:443'] } } } } as Integration, bundle())).toBeUndefined()
  })
})
