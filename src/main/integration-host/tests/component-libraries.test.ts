import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { ORIGIN, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { COMPONENT_DOCUMENT_PATH } from '../component-handler.js'
import { componentLaunchArgument, parseComponentLaunch } from '../component-launch.js'
import type { ComponentLaunch } from '../component-launch.js'
import { createHostHandler } from '../host-handler.js'
import { installedHostSpec } from '../installed-host-spec.js'
import { pinned } from './pinned-bundle.js'

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex')
const get = (path: string): Request => new Request(`${ORIGIN}${path}`)

const FILES: Record<string, string> = {
  '/logic/calc.wasm': 'the consumer',
  '/logic/calc.p2/calc.js': "export async function instantiate () {}\nconst hash = imports['orivon:lib/hash']; calc.fnName = 'orivon:lib/hash@0.1.0#sha256'",
  '/logic/calc.p2/calc.core.wasm': 'consumer core',
  '/libs/hash.wasm': 'the hash library',
  '/libs/hash.p2/hash.js': 'export async function instantiate () {}',
  '/libs/hash.p2/hash.core.wasm': 'library core',
  '/libs/other.wasm': 'a library nothing links',
  '/libs/other.p2/other.js': 'export async function instantiate () {}',
  '/secret.txt': 'a file of the bundle'
}
const HASH_LIBRARY = { declared: 'lib.hash@0.1.0', module: 'libs/hash.wasm', hash: hashOf(FILES['/libs/hash.wasm'] as string) }
const OTHER_LIBRARY = { declared: 'lib.other@1.0.0', module: 'libs/other.wasm', hash: hashOf(FILES['/libs/other.wasm'] as string) }
const COMPONENT = { module: 'logic/calc.wasm', hash: hashOf(FILES['/logic/calc.wasm'] as string), libraries: [HASH_LIBRARY, OTHER_LIBRARY] }

async function handlerFor (component = COMPONENT, files = FILES): Promise<Awaited<ReturnType<typeof createHostHandler>>> {
  const { storage, bundleHash } = await pinned(ORIGIN, files)
  return await createHostHandler({ storage, bundleHash, component }, ORIGIN)
}

describe('the host of a component that links a library', () => {
  it('serves the output of the library its glue imports, and the module of neither, and no library nothing links', async () => {
    const handler = await handlerFor()
    for (const path of ['/logic/calc.p2/calc.js', '/libs/hash.p2/hash.js', '/libs/hash.p2/hash.core.wasm']) expect((await handler(get(path))).status, path).toBe(200)
    for (const path of ['/logic/calc.wasm', '/libs/hash.wasm', '/libs/other.p2/other.js', '/libs/other.wasm', '/secret.txt']) expect((await handler(get(path))).status, path).toBe(404)
  })

  it('refuses everything when the library\'s module is not the file its declaration names', async () => {
    const handler = await handlerFor({ ...COMPONENT, libraries: [{ ...HASH_LIBRARY, hash: hashOf('another file') }] })
    for (const path of [COMPONENT_DOCUMENT_PATH, '/logic/calc.p2/calc.js', '/libs/hash.p2/hash.js']) expect((await handler(get(path))).status, path).toBe(404)
  })

  it('refuses everything when the library has no output beside its module', async () => {
    const { '/libs/hash.p2/hash.js': _glue, '/libs/hash.p2/hash.core.wasm': _core, ...without } = FILES
    const handler = await handlerFor(COMPONENT, without)
    expect((await handler(get(COMPONENT_DOCUMENT_PATH))).status).toBe(404)
  })

  it('refuses everything when a file of the library was altered on disk before the host started', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN, FILES)
    await storage.writeAsset(ORIGIN, '/libs/hash.p2/hash.core.wasm', new TextEncoder().encode('another core'))
    const handler = await createHostHandler({ storage, bundleHash, component: COMPONENT }, ORIGIN)
    expect((await handler(get('/libs/hash.p2/hash.core.wasm'))).status).toBe(404)
    expect((await handler(get(COMPONENT_DOCUMENT_PATH))).status).toBe(404)
  })

  it('starts when the site declares no library the glue imports, and the Worker names it when it links', async () => {
    const handler = await handlerFor({ ...COMPONENT, libraries: [OTHER_LIBRARY] })
    expect((await handler(get(COMPONENT_DOCUMENT_PATH))).status).toBe(200)
    expect((await handler(get('/libs/hash.p2/hash.js'))).status).toBe(404)
  })
})

describe('what the host document is told of libraries', () => {
  const LAUNCH: ComponentLaunch = {
    glue: 'https://calc.example/logic/calc.p2/calc.js',
    base: 'https://calc.example/logic/calc.p2/',
    egress: false,
    background: false,
    libraries: { 'lib.hash@0.1.0': { glue: 'https://calc.example/libs/hash.p2/hash.js', base: 'https://calc.example/libs/hash.p2/' } },
    codes: { 'CALC_0_1@calc.example': ['add'] }
  }
  const argument = (value: unknown): string => `--orivon-integration-component=${JSON.stringify(value)}`

  it('reads them back, and a launch with none as it always was', () => {
    expect(parseComponentLaunch([componentLaunchArgument(LAUNCH)])).toEqual(LAUNCH)
    const { libraries: _libraries, ...none } = LAUNCH
    expect(parseComponentLaunch([componentLaunchArgument(none)])).toEqual(none)
  })

  it.each([
    ['an id that is not a library\'s', { 'hash': LAUNCH.libraries?.['lib.hash@0.1.0'] }],
    ['a library with no glue', { 'lib.hash@0.1.0': { base: 'https://calc.example/libs/hash.p2/' } }],
    ['a library that is not an object', { 'lib.hash@0.1.0': 'https://calc.example/libs/hash.p2/hash.js' }],
    ['libraries as a list', []],
    ['more libraries than a site may link', Object.fromEntries(Array.from({ length: 65 }, (_value, index) => [`lib.l${String(index)}@1.0.0`, { glue: 'g', base: 'b' }]))]
  ])('has no launch for %s', (_name, libraries) => {
    expect(parseComponentLaunch([argument({ ...LAUNCH, libraries })])).toBeUndefined()
  })
})

describe('the host spec of a component in a site that has added libraries', () => {
  const HASH = 'b'.repeat(64)
  const CODE = 'CALC_0_1@site.example'
  const calc: Integration = { type: 'crypto', id: 'calc', name: 'Calc', codes: [CODE], hosting: 'component', module: 'logic/calc.wasm', hash: HASH }
  const library = (id: string, version: string, module: string, hash: string): Integration => ({ type: 'library', id, name: id, library: `lib.${id}@${version}`, module, hash })
  const principal = integrationPrincipal(ORIGIN, 'calc')!

  function specOf (...others: Integration[]): ReturnType<typeof installedHostSpec> {
    const grant = grantFor(calc, ORIGIN, { bundleHash: HASH })
    const entries = seeded(installed(calc, CODE), ...others.map((declaration) => installed(declaration, declaration.type)))
    const grants = { get: (asked: string) => (asked === grant.principal ? grant : undefined) }
    return installedHostSpec({ entries: () => entries, grants } as unknown as Parameters<typeof installedHostSpec>[0], {} as unknown as LoaderStorage, principal, (code) => code === CODE ? ['add'] : [], true)
  }

  it('lists each library of the site under the id it is declared under, with the module to check and where its output sits', () => {
    const spec = specOf(library('hash', '0.1.0', 'libs/hash.wasm', 'c'.repeat(64)))
    expect(spec?.component?.libraries).toEqual({ 'lib.hash@0.1.0': { glue: `${ORIGIN}/libs/hash.p2/hash.js`, base: `${ORIGIN}/libs/hash.p2/` } })
    expect(spec?.source.component?.libraries).toEqual([{ declared: 'lib.hash@0.1.0', module: 'libs/hash.wasm', hash: 'c'.repeat(64) }])
  })

  it('lists none when the site has added none, and ignores a library whose module is not a .wasm file of the site', () => {
    expect(specOf()?.component?.libraries).toBeUndefined()
    expect(specOf()?.source.component?.libraries).toBeUndefined()
    expect(specOf(library('hash', '0.1.0', 'libs/hash.js', 'c'.repeat(64)))?.component?.libraries).toBeUndefined()
  })

  it('keeps the first row of an id the site declared twice', () => {
    const spec = specOf(library('hash', '0.1.0', 'libs/a.wasm', 'c'.repeat(64)), library('hash2', '0.1.0', 'libs/b.wasm', 'd'.repeat(64)))
    expect(Object.keys(spec?.component?.libraries ?? {}).sort()).toEqual(['lib.hash2@0.1.0', 'lib.hash@0.1.0'])
    const same = specOf(library('hash', '0.1.0', 'libs/a.wasm', 'c'.repeat(64)), { ...library('hash', '0.1.0', 'libs/b.wasm', 'd'.repeat(64)), id: 'again' })
    expect(same?.source.component?.libraries?.map((each) => each.module)).toEqual(['libs/a.wasm'])
  })
})
