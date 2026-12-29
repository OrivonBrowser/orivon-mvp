// A network node that runs a program the person installed, in the real shell: the install question names the program, the file and each command line as a
// severe grant; a site's call is answered through the program, which gets only the listed environment; the program's whole process tree ends when the
// node closes it, when the grant is taken back, when the node's host ends and when the browser quits, though it ignores the polite signal; the integration's
// page gives the grant back on the person's Allow; and a site, another type and a code of the site's own that it calls a model's are refused. The program
// is a copy of the runtime the spec runs on, a native file (test/apps/integrations/native-node/).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-native.test.ts
import { chmodSync, copyFileSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { KILL_GRACE_MS } from '../../src/main/native/limits.js'
import { alive } from '../../src/main/native/tests/support.js'
import { PROGRAM_FILE, nativeNodeBundle } from '../apps/integrations/native-node/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, readChoiceDetails, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { openSite } from './code-support.js'
import { outcome, rowIds, seam, startInstall } from './install-seam-support.js'
import { asking, siteRespond, textOf } from './site-models-support.js'

const SITE = 'native.eth'
const ORIGIN = `https://${SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'chat') ?? ''
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 2 + 240_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const folderOfAnother = (file: string): string | undefined => {
  for (let folder = dirname(realpathSync(file)); folder !== dirname(folder); folder = dirname(folder)) {
    if (![process.getuid?.(), 0].includes(statSync(folder).uid)) return folder
  }
  return undefined
}

it('[app:integration-native-program] a node the person added runs its declared program for a site\'s call, ends its whole tree, and a site, another type and a code of its own are refused', async () => {
  await runPhase('integration-native', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-native-e2e-'))
    const program = join(dir, process.platform === 'win32' ? `${PROGRAM_FILE}.exe` : PROGRAM_FILE)
    copyFileSync(process.execPath, program)
    chmodSync(program, 0o700)
    // Orivon starts no program under a folder that is neither the person's nor root's, which a shared machine's temporary folder can be.
    if (process.platform !== 'win32') expect(folderOfAnother(program), 'a folder above the fixture program belongs to another user: set TMPDIR to a folder under yours').toBeUndefined()
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    const started: number[] = []
    try {
      check(`the fixture program is a native file of this person's (${String(statSync(program).mode)})`, statSync(program).isFile())
      rig = await startRig({
        good: await withDeclaredTree(nativeNodeBundle({ dir })),
        other: await withDeclaredTree(nativeNodeBundle({ dir, own: true, appId: 'other.example' })),
        search: await withDeclaredTree(nativeNodeBundle({ dir, type: 'search', appId: 'search.example' })),
        site: await withDeclaredTree(nativeNodeBundle({ dir, site: true, appId: 'site.example' }))
      }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'good', 'other.eth': 'other', 'search.eth': 'search', 'site.eth': 'site' }, owners: ownedByPublisher(SITE, 'other.eth', 'search.eth', 'site.eth'), env: { ORIVON_KEPT: 'kept', ORIVON_DROPPED: 'dropped' } })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      await startInstall(app, ORIGIN)
      const page = await waitQuestion(app, 90_000)
      await page.waitForSelector('.q:not(.arming)')
      const row = (await readChoiceDetails(page)).find((each) => each.message === 'Run Fixture shell, a program on this computer')
      const [runs = '', folders = '', variables = '', lead, ...commands] = row?.lines ?? []
      check(`the question names the program and the file, and claims to know whose it is only where that is checked (${runs})`, runs.includes(`Orivon starts only a file named ${PROGRAM_FILE}`) && runs.includes('belongs to you') === (process.platform !== 'win32'))
      check(`it says the folder looked in first and the variables it adds (${JSON.stringify([folders, variables])})`, folders.startsWith('It is looked for in "') && variables.startsWith('It is also given these variables of your environment, where set: '))
      check(`and lists each command line as its author's (${JSON.stringify([lead, commands])})`, lead === 'The integration\'s author wrote the commands it is started with:' && commands.length === 4 && commands.every((line) => line.startsWith(`${PROGRAM_FILE} -e "`)) && commands[0] === `${PROGRAM_FILE} -e "process.stdin.pipe(process.stdout)"`)
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`it is added (${JSON.stringify(added)})`, added.outcome === 'installed')

      const reader = await openSite(app, findChrome(app), 'native-reader', [{ code: 'LLM_0_1', groups: ['respond'], budgets: { respond: 100_000 } }])
      const call = async (order: string): Promise<string> => {
        const answer = await siteRespond(reader.site, reader.view, asking(order))
        return answer.error === null ? textOf(answer) : `failed ${JSON.stringify(answer.error)}`
      }
      const said = await call('say hello')
      check(`a site's call is answered through the program (${said})`, said === 'hello|null')
      const shown = await call('run show')
      check(`a declared argument reaches it whole, in an empty folder, with only the listed environment (${shown})`, shown === 'one $(two) {word}/0/kept||0')
      const unknown = await call('run nope')
      check(`a command the declaration does not name is refused (${unknown})`, unknown === 'refused: invalid')

      const running = async (command = 'tree'): Promise<number[]> => {
        const answer = await call(`start ${command}`)
        const pids = answer.split(' ').map(Number)
        check(`a program with a child is running (${answer})`, pids.length === 2 && pids.every((pid) => Number.isInteger(pid) && alive(pid)))
        started.push(...pids)
        return pids
      }
      const gone = async (pids: readonly number[], within = 15_000): Promise<boolean> => await waitFor(async () => !pids.some(alive), within)

      const closed = await running()
      const stopped = await call('stop')
      check(`closing it ends the whole tree (${stopped})`, stopped === 'stopped null' && await gone(closed))

      const revoked = await running()
      await seam(app, 'setGrant', PRINCIPAL, 'capability:native.run', false)
      check('taking the grant back ends the whole tree', await gone(revoked))
      const after = await call('say again')
      check(`and nothing starts without it (${after})`, after === 'refused: denied')
      const settings = await openIntegrations(app, findChrome(app), entryPath(`${ORIGIN}#chat`))
      const kept = settings.locator('.row-list .row', { hasText: 'Run Fixture shell, a program on this computer' })
      const words = await kept.locator('.row-detail').innerText()
      check(`the integration's page keeps the row, and names the file and the commands (${words})`, words.includes(`a file named ${PROGRAM_FILE}`) && words.includes(`${PROGRAM_FILE} -e "process.stdin.pipe(process.stdout)"`))
      await kept.locator('.btn', { hasText: 'Allow' }).click()
      await answerQuestion(app, 'Allow')
      await kept.locator('.grant-state', { hasText: 'Required' }).waitFor()
      const again = await call('say again')
      check(`an Allow there, once the question is answered, lets it run (${again})`, again === 'again|null')

      const hosted = await running()
      await seam(app, 'end', PRINCIPAL)
      check('the node\'s host ending ends the whole tree', await gone(hosted))

      for (const [name, origin, why] of [['a code of its own that it calls a model\'s', 'https://other.eth', 'not-a-model'], ['another type', 'https://search.eth', undefined], ['a site', 'https://site.eth', undefined]] as const) {
        const before = rowIds(userData)
        await startInstall(app, origin)
        const refused = await outcome(app, origin === 'https://other.eth' ? 2 : origin === 'https://search.eth' ? 3 : 4)
        check(`${name} is refused and nothing is added (${JSON.stringify(refused)})`, refused.outcome !== 'installed' && (why === undefined || refused.refusals?.[0]?.code === why) && JSON.stringify(rowIds(userData)) === JSON.stringify(before))
      }
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)

      const deaf = await running('deaf')
      await reader.site.close()
      const browser = app.process()
      const left = new Promise<void>((resolve) => { browser.once('exit', () => { resolve() }) })
      // Not awaited: the quit takes this call's own target with it. The browser leaves by itself, since the harness would end a process tree it had to kill.
      const asked = Date.now()
      void app.evaluate(({ app: electron }) => { electron.quit() }).catch(() => {})
      const ended = await gone(deaf)
      const endedIn = Date.now() - asked
      // The ordinary grace is as long as a quit waits in all, so a program killed after it is killed only if the browser happens to be late.
      check(`a program that ignores the polite signal is ended with its child early in the quit (${String(endedIn)} ms)`, ended && endedIn < KILL_GRACE_MS)
      await left
      check('and the browser quits', !deaf.some(alive))
    } finally {
      if (app !== undefined) await closeElectron(app)
      for (const pid of started) if (alive(pid)) process.kill(pid, 'SIGKILL')
      if (rig !== undefined) await rig.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
