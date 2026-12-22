// A network node that runs a program the person installed, in the real shell: the install question names the program and the file as a severe
// grant; a site's call is answered through the program, which gets only the listed environment; the program's whole process tree ends when the
// node closes it, when the grant is taken back, when the node's host ends and when the browser quits; and a site, another type and a code that is
// not a model's are refused. The program is a copy of the runtime the spec runs on, a native file (test/apps/integrations/native-node/).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-native.test.ts
import { chmodSync, copyFileSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { PROGRAM_FILE, NATIVE_CODE, nativeNodeBundle } from '../apps/integrations/native-node/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { openSite, runCode } from './code-support.js'
import { outcome, rowIds, seam, startInstall } from './install-seam-support.js'

const SITE = 'native.eth'
const ORIGIN = `https://${SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'chat') ?? ''
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 2 + 240_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

it('[app:integration-native-program] a node the person added runs its declared program for a site\'s call, ends its whole tree, and a site, another type and a code that is no model\'s are refused', async () => {
  await runPhase('integration-native', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-native-e2e-'))
    const program = join(dir, process.platform === 'win32' ? `${PROGRAM_FILE}.exe` : PROGRAM_FILE)
    copyFileSync(process.execPath, program)
    chmodSync(program, 0o700)
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      check(`the fixture program is a native file of this person's (${String(statSync(program).mode)})`, statSync(program).isFile())
      rig = await startRig({
        good: await withDeclaredTree(nativeNodeBundle({ dir })),
        other: await withDeclaredTree(nativeNodeBundle({ dir, nodeKind: 'chain', appId: 'other.example', definer: 'other.eth' })),
        search: await withDeclaredTree(nativeNodeBundle({ dir, type: 'search', appId: 'search.example' })),
        site: await withDeclaredTree(nativeNodeBundle({ dir, site: true, appId: 'site.example' }))
      }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'good', 'other.eth': 'other', 'search.eth': 'search', 'site.eth': 'site' }, owners: ownedByPublisher(SITE, 'other.eth', 'search.eth', 'site.eth'), env: { ORIVON_KEPT: 'kept', ORIVON_DROPPED: 'dropped' } })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      await startInstall(app, ORIGIN)
      const page = await waitQuestion(app, 90_000)
      await page.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(page)
      const text = await page.locator('.q').innerText()
      check(`the question names the program and the file (${JSON.stringify(asked.facts)} ${text})`, text.includes('Run Fixture shell, a program on this computer') && text.includes(`Orivon starts only a file named ${PROGRAM_FILE} that is yours.`))
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`it is added (${JSON.stringify(added)})`, added.outcome === 'installed')

      const reader = await openSite(app, findChrome(app), 'native-reader', [{ code: NATIVE_CODE, groups: ['chat'] }])
      const call = async (fn: string, ...args: unknown[]): Promise<string> => {
        const run = await runCode(reader.site, reader.view, NATIVE_CODE, [{ fn, args }], { groups: ['chat'] })
        const step = run.steps[0]
        return step?.ok === true ? (step.value as { text: string }).text : `failed ${JSON.stringify(step)}`
      }
      const said = await call('say', 'hello')
      check(`a site's call is answered through the program (${said})`, said === 'hello|null')
      const shown = await call('ask', 'show', 'a:b', 'one $(two)')
      check(`slots are whole arguments and only the listed environment reaches it (${shown})`, shown === 'a:b/one $(two)/kept||0')
      const unknown = await call('ask', 'nope', '', '')
      check(`a command the declaration does not name is refused (${unknown})`, unknown === 'refused: invalid')
      const optionWord = await call('ask', 'show', '-c', 'x')
      check(`a word that would be an option is refused (${optionWord})`, optionWord === 'refused: invalid')

      const running = async (): Promise<number> => {
        const pid = Number(await call('start'))
        check(`a program with a child is running (${String(pid)})`, Number.isInteger(pid) && alive(pid))
        return pid
      }
      const gone = async (pid: number): Promise<boolean> => await waitFor(async () => !alive(pid), 15_000)

      const closed = await running()
      const stopped = await call('stop')
      check(`closing it ends the whole tree (${stopped})`, stopped === 'stopped null' && await gone(closed))

      const revoked = await running()
      await seam(app, 'setGrant', PRINCIPAL, 'capability:native.run', false)
      check('taking the grant back ends the whole tree', await gone(revoked))
      const after = await call('say', 'again')
      check(`and nothing starts without it (${after})`, after === 'refused: denied')
      await seam(app, 'setGrant', PRINCIPAL, 'capability:native.run', true)

      const hosted = await running()
      await seam(app, 'end', PRINCIPAL)
      check('the node\'s host ending ends the whole tree', await gone(hosted))

      for (const [name, origin, why] of [['a code that is not a model\'s', 'https://other.eth', 'program-not-model'], ['another type', 'https://search.eth', undefined], ['a site', 'https://site.eth', undefined]] as const) {
        const before = rowIds(userData)
        await startInstall(app, origin)
        const refused = await outcome(app, origin === 'https://other.eth' ? 2 : origin === 'https://search.eth' ? 3 : 4)
        check(`${name} is refused and nothing is added (${JSON.stringify(refused)})`, refused.outcome !== 'installed' && (why === undefined || refused.refusals?.[0]?.code === why) && JSON.stringify(rowIds(userData)) === JSON.stringify(before))
      }
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)

      const quitting = await running()
      await reader.site.close()
      await closeElectron(app)
      app = undefined
      check('quitting the browser ends the whole tree', await gone(quitting))
    } finally {
      if (app !== undefined) await closeElectron(app)
      if (rig !== undefined) await rig.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
