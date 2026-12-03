// A logic component that links a library, installed from a site and run in its host's Worker. The site (test/apps/integrations/libraries/,
// component-site.mjs) defines LIBHASH_0_1@library-component.eth, declares a library (`lib.hash@0.1.0`, a SHA-256 component that imports
// nothing) and a crypto integration whose component imports the library's interface and answers the code by handing it the bytes it is
// asked about. The host starts with no tab of the site open; the library is instantiated in the component's own Worker, so one Worker
// serves both; every function answers with the hash the platform's own SHA-256 gives, for small input and for a large one, and for a
// hash taken of a hash; and a site whose library glue was edited by hand to name a socket is refused at install and leaves nothing
// behind. The functions are exercised by the test build's seam in the host document's own world.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-library-component.test.ts
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { LIBRARY_COMPONENT_CODE, LIBRARY_COMPONENT_SITE, LIBRARY_GLUE_PATH, libraryComponentFiles, libraryComponentSiteFiles } from '../apps/integrations/libraries/component-site.mjs'
import { seam } from './component-page-support.js'

const EDITED_SITE = 'library-edited.eth'
const ORIGIN = `https://${LIBRARY_COMPONENT_SITE}`
const EDITED_ORIGIN = `https://${EDITED_SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'digest') ?? ''
const COMPONENT_DOCUMENT = `${ORIGIN}/.orivon-integration/component.html`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + APP_CLOSE_RACE_MS * 3 + 300_000
const LARGE_BYTES = 256 * 1024

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Facts { readonly url: string, readonly type: string }
interface Started { readonly ok: boolean, readonly reason?: string, readonly detail?: string }
interface Installed { readonly outcome: string, readonly ids?: string[], readonly refusals?: Array<{ code: string, words: string }> }
type Answer = { ok: true, value: unknown } | { ok: false, code: unknown, message: string }

const installedIds = (userData: string): string[] => [...new Set(readInstalledEntries(userData).map((entry) => entry.id))].sort()
/** Every file kept for an origin's bundle, pin and staging included; an empty folder is not a file. */
const filesKept = (userData: string, origin: string): string[] => {
  const folder = join(userData, 'integrations', 'bundles', originHash(origin))
  return existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => statSync(join(folder, name)).isFile()) : []
}
const sha256 = (bytes: Uint8Array): Buffer => createHash('sha256').update(bytes).digest()
const bytesOf = (value: unknown): number[] => Object.values(value as object) as number[]
const ask = async (app: ElectronApplication, fn: string, data: Uint8Array): Promise<Answer> =>
  await seam<Answer>(app, 'callProvided', PRINCIPAL, LIBRARY_COMPONENT_CODE, fn, [data], 5_000)

/** The site with the glue of its library edited by hand to name a socket. */
function editedSite (): Record<string, string | Uint8Array> {
  const glue = new TextDecoder().decode(libraryComponentFiles()[LIBRARY_GLUE_PATH])
  return libraryComponentSiteFiles({ appId: 'library.edited.example', files: { [LIBRARY_GLUE_PATH]: `${glue}\nconst reach = imports['wasi:sockets/tcp']` } })
}

it('[app:library-linked-into-component] a component links the library its site declares, which is instantiated in its Worker with only the harmless part of what it holds, and a library whose glue names a socket is refused at install', async () => {
  await runPhase('library-component', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[library-component] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const folder = mkdtempSync(join(tmpdir(), 'orivon-library-component-e2e-'))
    let rig: Awaited<ReturnType<typeof startRig>> | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await withDeclaredTree(libraryComponentSiteFiles()), edited: await withDeclaredTree(editedSite()) }, {})
      app = await launchPhase(rig, { names: { [LIBRARY_COMPONENT_SITE]: 'v1', [EDITED_SITE]: 'edited' } })
      const userData = profileOf(app)

      const standards = await seam<Installed>(app, 'install', `${ORIGIN}/`, ['libhash-standard'])
      const installed = await seam<Installed>(app, 'install', `${ORIGIN}/`, ['hash', 'digest'])
      if (standards.outcome !== 'installed' || installed.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify([standards, installed])}`)
      const rows = installedIds(userData)
      check(`the library and the component are installed (${JSON.stringify(rows)})`, rows.includes(`${ORIGIN}#hash`) && rows.includes(`${ORIGIN}#digest`))

      const started = await seam<Started>(app, 'start', PRINCIPAL)
      if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
      const [host, ...others] = await seam<Facts[]>(app, 'hosts')
      check(`one host is alive, and it is the component's: the library has none of its own (${JSON.stringify([host, others.length])})`, others.length === 0 && host?.url === COMPONENT_DOCUMENT)
      check('no Worker has been started: the first call starts it', await seam<number>(app, 'componentWorkers', PRINCIPAL) === 0)

      const abc = new TextEncoder().encode('abc')
      const digest = await ask(app, 'digest', abc)
      check(`the component links the library and the library answers a call made through it (${JSON.stringify(digest)})`,
        digest.ok && Buffer.from(bytesOf(digest.value)).equals(sha256(abc)))
      check('one Worker serves both the component and the library', await seam<number>(app, 'componentWorkers', PRINCIPAL) === 1)

      const hex = await ask(app, 'hex', abc)
      check(`the digest the library gives is the platform's own, known for "abc" (${JSON.stringify(hex)})`,
        hex.ok && hex.value === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
      const twice = await ask(app, 'twice', abc)
      check(`the library is entered again after it answered: a hash of its own hash (${JSON.stringify(twice)})`,
        twice.ok && twice.value === sha256(sha256(abc)).toString('hex'))

      const large = new Uint8Array(LARGE_BYTES).map((_value, index) => (index * 7 + 3) & 0xff)
      const bigHex = await ask(app, 'hex', large)
      check(`a large input crosses into the library's memory and back (${LARGE_BYTES} bytes, ${JSON.stringify(bigHex)})`, bigHex.ok && bigHex.value === sha256(large).toString('hex'))
      let steady = true
      for (let round = 0; round < 25; round += 1) {
        const data = new Uint8Array([round, round + 1, round + 2])
        const answer = await ask(app, 'hex', data)
        steady = steady && answer.ok && answer.value === sha256(data).toString('hex')
      }
      check('and the library answers 25 calls in a row, each as the platform would', steady)
      check('no second Worker was started for any of it', await seam<number>(app, 'componentWorkers', PRINCIPAL) === 1)

      const wrongType = await seam<Answer>(app, 'callProvided', PRINCIPAL, LIBRARY_COMPONENT_CODE, 'hex', ['text'], 5_000)
      check(`a call whose argument is not bytes is refused before it reaches the library (${JSON.stringify(wrongType)})`, !wrongType.ok)

      const refused = await seam<Installed>(app, 'install', `${EDITED_ORIGIN}/`, ['hash', 'digest'])
      check(`a library whose glue names a socket is refused at install, naming it (${JSON.stringify(refused.refusals)})`,
        refused.outcome === 'refused' && refused.refusals?.[0]?.code === 'glue-refused' && /wasi:sockets\/tcp/.test(refused.refusals[0].words))
      const kept = filesKept(userData, EDITED_ORIGIN)
      check(`the refusal left no row, no record and no file of the edited site (${JSON.stringify({ rows: installedIds(userData), kept })})`,
        installedIds(userData).join() === rows.join() && kept.length === 0)

      await seam(app, 'end', PRINCIPAL)
      check('ending the host removes its view', (await seam<Facts[]>(app, 'hosts')).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:library-linked-into-component] a component added on its own brings the library its site declares, and answers', async () => {
  await runPhase('library-component-alone', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[library-component] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    let rig: Awaited<ReturnType<typeof startRig>> | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await withDeclaredTree(libraryComponentSiteFiles()) }, {})
      app = await launchPhase(rig, { names: { [LIBRARY_COMPONENT_SITE]: 'v1' } })
      const standards = await seam<Installed>(app, 'install', `${ORIGIN}/`, ['libhash-standard'])
      const installed = await seam<Installed>(app, 'install', `${ORIGIN}/`, ['digest'])
      if (standards.outcome !== 'installed' || installed.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify([standards, installed])}`)
      const rows = installedIds(profileOf(app))
      check(`the library came with the component (${JSON.stringify(rows)})`, rows.includes(`${ORIGIN}#hash`) && rows.includes(`${ORIGIN}#digest`))
      const started = await seam<Started>(app, 'start', PRINCIPAL)
      if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
      const hex = await ask(app, 'hex', new TextEncoder().encode('abc'))
      check(`the component answers through the library (${JSON.stringify(hex)})`, hex.ok && hex.value === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
      await seam(app, 'end', PRINCIPAL)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
