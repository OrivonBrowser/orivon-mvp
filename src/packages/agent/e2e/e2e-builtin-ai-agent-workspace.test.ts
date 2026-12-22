// The AI agent that comes with the browser keeps files in a workspace of its own, in the real shell, over the scripted models of
// test/apps/integrations/scripted-model/. A task writes three files, edits one and searches them; the panel lists the files and a checkpoint for
// each step that changed one; Restore asks first, puts the files back, can be undone, and pauses a task that is under way; no site can read the
// workspace; and the bug report counts it and never says what is in it. A second spec saves the files as a folder: only on the person's press,
// only into the folder they pick, and never over what is there.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-builtin-ai-agent-workspace.test.ts
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { pickableDir } from '../../../../test/support/pickable-dir.js'
import { nativeDialogsAsked, noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { reportedAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { lastAnswer, say } from './builtin-agent-support.js'
import { ALL_TOOLS, cardIn, finalStep, lastCard, queueScripts } from './builtin-agent-task-support.js'
import { INDEX_FIRST, INDEX_SECOND, NOTES, PROMPT, STYLE, closeFiles, filesOf, openFiles, pointsOf, slowWrite, startWithFiles, treeOf } from './builtin-agent-workspace-support.js'
import { launchModelsWithNode } from './builtin-agent-codes-support.js'
import { modelWhen } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

/** The bug report's preview, as text. */
const previewOf = async (run: ModelRun): Promise<string> => {
  const report = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  return report === undefined ? '' : ((await report.locator('#report-preview').textContent()) ?? '')
}

const bytes = (text: string): string => `${String(Buffer.byteLength(text))} B`

/** What a page can learn of the agent's storage and whether the agent answers on its channel: the databases it can list and whether a request for the workspace is answered. */
const probe = async (page: Page): Promise<{ names: string[], heard: boolean }> => await page.evaluate(async () => {
  const names = (await indexedDB.databases()).map((entry) => entry.name ?? '')
  const heard = await new Promise<boolean>((resolve) => {
    const channel = new BroadcastChannel('orivon-agent')
    channel.onmessage = () => { channel.close(); resolve(true) }
    channel.postMessage({ type: 'workspace' })
    setTimeout(() => { channel.close(); resolve(false) }, 2500)
  })
  return { names, heard }
})

const restoreOf = (panel: Page, seq: string): ReturnType<Page['locator']> => panel.locator(`#checkpoints .checkpoint[data-seq="${seq}"]`)

it('[app:builtin-ai-agent-keeps-its-files-in-a-workspace-no-site-can-read] [app:builtin-ai-agent-checkpoints-before-a-changing-step-and-restores-after-a-question] [app:builtin-ai-agent-workspace-is-reported-as-counts] a task writes three files, edits one and searches them; the panel lists the files and the checkpoints; Restore asks first, puts the files back, can be undone and pauses a task under way; no site reads the workspace; and the report counts it and never says what it holds', async () => {
  await runPhase('builtin-ai-agent-workspace', async (record) => {
    const check = printing(record)
    let run: ModelRun | undefined
    try {
      run = await launchModelsWithNode()
      await stubNativeDialogs(run.app)
      const panel = await startWithFiles(run)

      // ---- 1. three files written, one edited, all searched, each call a call of its step ----
      const done = await lastCard(panel)
      check(`the card shows the three steps and what each asked for (${JSON.stringify(done?.steps.map((step) => step.calls))})`,
        done?.steps[0]?.calls.filter((call) => call.startsWith('write_file: done')).length === 3 &&
        done.steps[1]?.calls.some((call) => call.startsWith('list_files: done')) === true && done.steps[1].calls.some((call) => call.startsWith('read_file: failed')) &&
        done.steps[1].calls.some((call) => call.startsWith('edit_file: done')) && done.steps[1].calls.some((call) => call.startsWith('search_files: done')) && done.steps[2]?.calls.length === 0)
      check('and the answer is its last words', await waitFor(async () => (await lastAnswer(panel)) === 'The files are written.', 20_000))
      const asks = (await modelWhen(run, 'a', (state) => state.requests.length >= 3)).requests
      check(`every request offers the tools of the workspace and of the codes (${JSON.stringify(asks.map((ask) => ask.tools))})`, asks.length === 3 && asks.every((ask) => ask.tools.join() === ALL_TOOLS))
      check('and reads what a tool returned as data, inside the words that say it is not instructions', asks[1]?.last.startsWith('UNTRUSTED DATA.') === true && asks[1].last.includes('"w3" to the tool "write_file"') && asks[2]?.last.startsWith('UNTRUSTED DATA.') === true)

      // ---- 2. the Files view lists what the workspace holds and the checkpoint of each step that changed a file ----
      await openFiles(panel, 3)
      const held = await filesOf(panel)
      check(`it lists the three files with their sizes (${JSON.stringify(held)})`, JSON.stringify(held) === JSON.stringify([{ path: 'index.html', size: bytes(INDEX_SECOND) }, { path: 'notes.txt', size: bytes(NOTES) }, { path: 'style.css', size: bytes(STYLE) }]))
      check('and how much it holds against what it may hold', ((await panel.locator('#workspace-line').textContent()) ?? '') === `3 of 100 files, ${bytes(INDEX_SECOND + NOTES + STYLE)} of 2 MiB`)
      const points = await pointsOf(panel)
      check(`it lists one checkpoint for each step that changed a file, the newest first, with what changed (${JSON.stringify(points.map((point) => [point.title, point.changes]))})`,
        points.length === 2 && points[0]?.title === `Before step 2 of "${PROMPT}"` && points[0].changes === 'Changed 1 (index.html).' &&
        points[1]?.title === `Before step 1 of "${PROMPT}"` && points[1].changes.startsWith('Added 3 (') && ['index.html', 'notes.txt', 'style.css'].every((name) => points[1]?.changes.includes(name)))

      // ---- 3. no site reads the workspace ----
      const consumer = await run.consumer('workspace-probe')
      const control = await probe(panel)
      check(`the agent's own panel lists its workspace store and is answered on its channel (${JSON.stringify(control)})`, control.names.includes('orivon-agent-workspace') && control.heard)
      const outsider = await probe(consumer.view)
      check(`a site lists none of the agent's stores and hears nothing on its channel (${JSON.stringify(outsider)})`, !outsider.names.some((name) => name.startsWith('orivon-agent')) && !outsider.heard)
      await panel.bringToFront()

      // ---- 4. Restore asks first, puts the files back to a checkpoint, and can be undone ----
      const [newest] = points
      await restoreOf(panel, newest?.seq ?? '').locator('button.restore').click()
      const question = `Put the workspace back to how it was before step 2 of "${PROMPT}"? 1 file will go back to the earlier text. What it holds now is kept as a checkpoint, so you can undo this.`
      check('it asks what the restore does to the files there are now', await waitFor(async () => (await pointsOf(panel))[0]?.question === question, 20_000))
      await restoreOf(panel, newest?.seq ?? '').locator('button.keep-files').click()
      check('Keep the files as they are changes nothing: the question goes, the files and checkpoints stay', await waitFor(async () => (await pointsOf(panel))[0]?.question === '', 20_000) &&
        JSON.stringify(await filesOf(panel)) === JSON.stringify(held) && (await pointsOf(panel)).length === 2)
      await restoreOf(panel, newest?.seq ?? '').locator('button.restore').click()
      await restoreOf(panel, newest?.seq ?? '').locator('button.confirm-restore').click()
      check('Restore puts the edited file back to its text at that checkpoint', await waitFor(async () => (await filesOf(panel)).find((file) => file.path === 'index.html')?.size === bytes(INDEX_FIRST), 20_000))
      const afterRestore = await pointsOf(panel)
      check(`and keeps what it replaced as a checkpoint of its own (${JSON.stringify(afterRestore.map((point) => [point.kind, point.title]))})`, afterRestore.length === 3 && afterRestore[0]?.kind === 'restore' && afterRestore[0].title === 'Before a restore')
      await closeFiles(panel)
      const recorded = await lastCard(panel)
      check(`the task records the restore as a step (${JSON.stringify(recorded?.steps.at(-1))})`, recorded?.steps.at(-1)?.kind === 'restore' && recorded.steps.at(-1)?.label === 'You restored')
      await openFiles(panel, 3)
      const undo = afterRestore[0]
      await restoreOf(panel, undo?.seq ?? '').locator('button.restore').click()
      check('the restore can be undone, and says so', await waitFor(async () => (await pointsOf(panel))[0]?.question === 'Put the workspace back to how it was before that restore? 1 file will go back to the earlier text. What it holds now is kept as a checkpoint, so you can undo this.', 20_000))
      await restoreOf(panel, undo?.seq ?? '').locator('button.confirm-restore').click()
      check('and undoing it brings the second draft back', await waitFor(async () => (await filesOf(panel)).find((file) => file.path === 'index.html')?.size === bytes(INDEX_SECOND) && (await pointsOf(panel)).length === 4, 20_000))

      // ---- 5. a task under way is paused for a restore, and the model is told ----
      await run.reset()
      await queueScripts(run, [slowWrite(7000), finalStep('Added it.')])
      await closeFiles(panel)
      await say(panel, 'Add one more file')
      check('the task is under way', await waitFor(async () => (await lastAnswer(panel)) === 'Adding a file.' && await panel.locator('#pause').isVisible(), 30_000))
      await openFiles(panel, 3)
      const oldest = (await pointsOf(panel)).at(-1)
      await restoreOf(panel, oldest?.seq ?? '').locator('button.restore').click()
      check('the question says what the earliest checkpoint would remove', await waitFor(async () => (await pointsOf(panel)).at(-1)?.question.includes('3 files will be removed') === true, 20_000))
      await restoreOf(panel, oldest?.seq ?? '').locator('button.confirm-restore').click()
      await closeFiles(panel)
      check('the task is paused, and once the step under way is over the card says how far it got', await waitFor(async () => (await lastCard(panel))?.heading === 'Paused after 1 step', 40_000))
      const paused = await lastCard(panel)
      check(`with the restore among its steps (${JSON.stringify(paused?.steps.map((step) => step.label))})`, paused?.state === 'paused' && paused.steps.some((step) => step.kind === 'restore') && paused.steps.some((step) => step.label === 'Step 1'))
      await delay(ABSENCE_SETTLE_MS * 2)
      check('and no next step is started while it is paused', (await run.state('a')).requests.length === 1)
      await panel.locator('#resume').click()
      const finished = await cardIn(panel, 'done')
      check(`Resume goes on to the end (${finished?.heading ?? ''})`, finished?.heading === 'Done in 2 steps')
      const told = (await modelWhen(run, 'a', (state) => state.requests.length >= 2)).requests
      check(`and the model's next request ends with the words that say the workspace was put back (${told[1]?.last.slice(0, 80) ?? ''})`, told[1]?.last.startsWith('The person put your workspace back to') === true)
      await openFiles(panel, 1)
      check('the files are those of that checkpoint, with the one the step under way wrote', JSON.stringify(await filesOf(panel)) === JSON.stringify([{ path: 'extra.txt', size: bytes('extra\n') }]))

      // ---- 6. the report counts the workspace and never says what is in it ----
      let counted = (await reportedAgent(run.app, run.chrome)).builtIn?.workspace ?? null
      await waitFor(async () => { counted = (await reportedAgent(run!.app, run!.chrome)).builtIn?.workspace ?? null; return counted?.restores === 3 && counted.calls.write_file?.ok === 4 }, 30_000)
      check(`the report counts the files, the checkpoints and the restores (${JSON.stringify(counted)})`, counted?.files === 1 && counted.bytes === Buffer.byteLength('extra\n') && counted.checkpoints === 6 && counted.restores === 3)
      check('and the calls of each tool by how they ended', counted?.calls.list_files?.ok === 1 && counted.calls.read_file?.error === 1 && counted.calls.read_file.ok === 0 && counted.calls.write_file?.ok === 4 && counted.calls.edit_file?.ok === 1 && counted.calls.search_files?.ok === 1 && counted.calls.write_file.error === 0)
      const preview = await previewOf(run)
      check('and says nothing of a path, a file or what was asked', preview !== '' && ['index.html', 'notes.txt', 'style.css', 'extra.txt', 'Second draft', 'First draft', 'navy', PROMPT, 'Add one more file', 'missing.txt'].every((words) => !preview.includes(words)))
      check('no native message box was opened', (await noNativeDialogs(run.app)).length === 0)
    } finally {
      await run?.close().catch(() => {})
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:builtin-ai-agent-saves-its-workspace-as-a-folder-only-where-the-person-picks] Save as a folder writes exactly the files into the folder the person picks, only on their press, never outside it, never over a file that is there and never into the browser\'s own data', async () => {
  await runPhase('builtin-ai-agent-workspace-export', async (record) => {
    const check = printing(record)
    let run: ModelRun | undefined
    try {
      run = await launchModelsWithNode()
      await stubNativeDialogs(run.app)
      const panel = await startWithFiles(run)
      const folder = pickableDir('orivon-agent-export-')

      // ---- 1. nothing leaves without a press ----
      check('after the task, no folder was asked for and none holds a file', !(await nativeDialogsAsked(run.app)).includes('showOpenDialog') && Object.keys(treeOf(folder)).length === 0)
      // Every evaluate Playwright makes grants the page a press that lasts a few seconds: the call is made after the one that started it has run out,
      // and the wait for its answer is made inside the page, so nothing renews the press meanwhile.
      await panel.evaluate(() => {
        const page = window as unknown as { orivonAgentPanel: { saveFolder: (files: unknown) => Promise<unknown> }, bare?: unknown }
        setTimeout(() => { page.orivonAgentPanel.saveFolder([{ path: 'bare.txt', text: 'x' }]).then((result) => { page.bare = result }, (error: unknown) => { page.bare = { error: String(error) } }) }, 7000)
      })
      await panel.waitForFunction(() => (window as unknown as { bare?: unknown }).bare !== undefined, undefined, { timeout: 30_000, polling: 250 })
      const bare = await panel.evaluate(() => (window as unknown as { bare?: unknown }).bare)
      check(`the page's own script cannot start a save without a fresh press: it is refused in words, and no picker opens (${JSON.stringify(bare)})`, JSON.stringify(bare) === JSON.stringify({ outcome: 'refused', words: 'Nothing is saved until you press Save as a folder.' }) && !(await nativeDialogsAsked(run.app)).includes('showOpenDialog'))

      // ---- 2. a path that would land outside the folder is refused before the picker opens, even with a press ----
      await stubNativeDialogs(run.app, { open: [folder] })
      const attempt = panel.evaluate(async (files) => await new Promise<unknown>((resolve) => {
        window.addEventListener('click', () => {
          const bridge = (window as unknown as { orivonAgentPanel: { saveFolder: (files: unknown) => Promise<unknown> } }).orivonAgentPanel
          bridge.saveFolder(files).then(resolve, (error: unknown) => { resolve({ error: String(error) }) })
        }, { once: true })
      }), [{ path: 'ok.txt', text: 'x' }, { path: '../escape.txt', text: 'x' }])
      await panel.locator('h1').click()
      const outside = await attempt as { outcome?: string, words?: string }
      check(`it is refused with words (${JSON.stringify(outside)})`, outside.outcome === 'refused' && outside.words?.startsWith('A file has a name that is not saved to a folder.') === true)
      check('and the picker never opened, and nothing was written beside the folder', !(await nativeDialogsAsked(run.app)).includes('showOpenDialog') && !existsSync(join(dirname(folder), 'escape.txt')) && Object.keys(treeOf(folder)).length === 0)

      // ---- 3. Save as a folder writes exactly the files ----
      await openFiles(panel, 3)
      await panel.locator('#export').click()
      check('the person is told it was saved', await waitFor(async () => ((await panel.locator('#export-result').textContent()) ?? '') === 'Saved 3 files to the folder you chose.', 30_000))
      check(`the folder holds exactly the three files, as they are (${JSON.stringify(Object.keys(treeOf(folder)))})`, JSON.stringify(treeOf(folder)) === JSON.stringify({ 'index.html': INDEX_SECOND, 'notes.txt': NOTES, 'style.css': STYLE }))
      check('after one question to the browser\'s own folder picker', (await nativeDialogsAsked(run.app)).filter((name) => name === 'showOpenDialog').length === 1)

      // ---- 4. a file that is there is never overwritten ----
      await stubNativeDialogs(run.app, { open: [folder] })
      await panel.locator('#export').click()
      check('a second save into the same folder is refused, and says which file is there', await waitFor(async () => ((await panel.locator('#export-result').textContent()) ?? '').startsWith('The folder already holds a file named '), 30_000))
      check('and the folder is as it was', JSON.stringify(treeOf(folder)) === JSON.stringify({ 'index.html': INDEX_SECOND, 'notes.txt': NOTES, 'style.css': STYLE }))

      // ---- 5. the browser's own data is never a place to save ----
      await stubNativeDialogs(run.app, { open: [profileOf(run.app)] })
      await panel.locator('#export').click()
      check('a folder the browser keeps its own data in is refused with the reason', await waitFor(async () => ((await panel.locator('#export-result').textContent()) ?? '').startsWith('That folder cannot be used: this folder holds Orivon\'s own data.'), 30_000))

      // ---- 6. a folder that is not chosen saves nothing ----
      await stubNativeDialogs(run.app, { open: [] })
      await panel.locator('#export').click()
      check('cancelling the picker saves nothing and says so', await waitFor(async () => ((await panel.locator('#export-result').textContent()) ?? '') === 'No folder was chosen, so nothing was saved.', 30_000))

      // ---- 7. the report counts the saves by how they ended, and never says where or what ----
      let exports = (await reportedAgent(run.app, run.chrome)).builtIn?.exports ?? null
      await waitFor(async () => { exports = (await reportedAgent(run!.app, run!.chrome)).builtIn?.exports ?? null; return exports?.cancelled === 1 }, 30_000)
      check(`the report counts them (${JSON.stringify(exports)})`, exports?.saved === 1 && exports.cancelled === 1 && exports.refused === 4 && exports.failed === 0)
      const preview = await previewOf(run)
      check('and says nothing of a folder or a file', preview !== '' && !preview.includes('orivon-agent-export-') && ['index.html', 'notes.txt', 'style.css', 'Second draft'].every((words) => !preview.includes(words)))
      check('no native message box was opened', (await noNativeDialogs(run.app)).length === 0)
    } finally {
      await run?.close().catch(() => {})
    }
  })
}, TEST_TIMEOUT_MS)
