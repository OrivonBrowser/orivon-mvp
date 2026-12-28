// Visual QA of the Files view in the panel of the AI agent that comes with the browser: the workspace before it holds a file, the files and the
// checkpoints after a task wrote them, the question before a restore, the task's card with the restore among its steps, and the words after a
// save as a folder, each in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/
// for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { pickableDir } from '../../../../test/support/pickable-dir.js'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { viewAt } from '../../../../test/integrations/ai-agent-panel-support.js'
import { AGENT_PANEL_URL } from './builtin-agent-support.js'
import { startAgent } from './builtin-agent-task-support.js'
import { closeFiles, filesOf, openFiles, pointsOf, writeFiles } from './builtin-agent-workspace-support.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The address text, which the fixture page behind the panel puts there: it is not what the state is about. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The scroll bar of the Settings sidebar behind the panel: its thumb is as long as the sidebar is short of the window, so it moves whenever Settings gains an entry. */
const SETTINGS_SCROLL: Rect = { x: 262, y: 72, width: 12, height: 728 }

/** The line of each checkpoint that says when it was taken, in the window's coordinates and across the whole row: the time is the one thing that differs between runs. */
async function whenRects (app: ElectronApplication, panel: Page): Promise<Rect[]> {
  const view = await viewAt(app, AGENT_PANEL_URL)
  if (view === null) return []
  const inner = await panel.locator('.checkpoint').evaluateAll((items) => items.map((item) => {
    const row = item.getBoundingClientRect()
    const when = item.querySelector('.checkpoint-when')?.getBoundingClientRect()
    return when === undefined ? null : { x: row.x, y: when.y, width: row.width, height: when.height }
  }))
  return inner.flatMap((each) => each === null ? [] : [{ x: Math.floor(view.x + each.x) - 2, y: Math.floor(view.y + each.y) - 2, width: Math.ceil(each.width) + 4, height: Math.ceil(each.height) + 4 }])
}

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the Files view of the agent that comes with the browser shows an empty workspace, its files and checkpoints, the question before a restore, the restore in the task, and a saved folder (${scheme})`, async () => {
    let run: ModelRun | undefined
    try {
      run = await launchModels({ scheme })
      const { app } = run
      await stubNativeDialogs(app)
      await runPhase('visual workspace states of the built-in AI agent panel', async (check) => {
        // ---- the workspace before it holds a file ----
        const panel = await startAgent(run!)
        await openFiles(panel, 0)
        check('the view says there are no files and no checkpoint', await panel.locator('#no-files').isVisible() && await panel.locator('#no-checkpoints').isVisible() && await panel.locator('#export').isDisabled())
        await state(check, app, `builtin-agent-workspace-empty-${scheme}`, {
          expected: `The agent's page under the browser's strip shows the heading "Ask the agent" with three buttons beside it: "Back" (the one that leaves this view, shaded because the pointer stays over it), "Conversations" and "New". Under it a dim line reads "0 of 100 files, 0 B of 2 MiB", then a "Save as a folder" button that looks disabled (faded, not pressable). Under it the heading "Files" and a dim sentence that says the workspace holds no files yet and that nothing leaves until it is saved as a folder; then the heading "Checkpoints" and a dim sentence that says no checkpoint is kept yet and that one is kept before each step that changes a file. The chat box is not shown. Nothing overlaps and nothing is cut.`,
          action: 'Opened the agent\'s panel and pressed Files, with nothing written yet.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })
        await closeFiles(panel)

        // ---- the files and the checkpoints after a task wrote them ----
        await writeFiles(run!, panel)
        await openFiles(panel, 3)
        const points = await pointsOf(panel)
        check('the view lists three files and two checkpoints, each with a Restore button', points.length === 2 && await panel.locator('#checkpoints button.restore').count() === 2)
        await state(check, app, `builtin-agent-workspace-files-${scheme}`, {
          expected: `The agent's page shows the Files view: a dim line "3 of 100 files, 71 B of 2 MiB", an enabled "Save as a folder" button, the heading "Files" and three outlined rows (index.html with "36 B" at its right, notes.txt with "15 B", style.css with "20 B"), then the heading "Checkpoints" and two outlined cards, newest first. The first card is titled "Before step 2 of "Build a small page"" in bold, then "Changed 1 (index.html)." dimmer, then a dim date and time, then a "Restore" button. The second is titled "Before step 1 of "Build a small page"", then "Added 3 (index.html, notes.txt, style.css)." with the date and a "Restore" button. The list may scroll inside the panel. Nothing overlaps and nothing is cut.`,
          action: 'Had the agent write three files, edit one and search them, then opened Files.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL, ...await whenRects(app, panel)]
        })

        // ---- the question before a restore ----
        await panel.locator('#checkpoints .checkpoint').first().locator('button.restore').click()
        check('the question is on the newest checkpoint, with Restore and Keep the files as they are', await waitFor(async () => (await pointsOf(panel))[0]?.question.startsWith('Put the workspace back to how it was before step 2') === true, 20_000))
        await state(check, app, `builtin-agent-workspace-restore-question-${scheme}`, {
          expected: `The agent's page shows the Files view as before, but the first checkpoint card has a shaded, outlined box under its changes that reads: Put the workspace back to how it was before step 2 of "Build a small page"? 1 file will go back to the earlier text. What it holds now is kept as a checkpoint, so you can undo this. Under the box are two buttons, "Restore" and "Keep the files as they are". The first card has no other "Restore" button than the one in the box. The second card starts below it and may be cut by the list's scroll, which is the list scrolling and not a cut. Nothing else overlaps or is cut.`,
          action: 'Pressed Restore on the newest checkpoint and waited for its question.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL, ...await whenRects(app, panel)]
        })

        // ---- the restore among the task's steps ----
        await panel.locator('#checkpoints .checkpoint').first().locator('button.confirm-restore').click()
        check('the files are those of the checkpoint', await waitFor(async () => (await filesOf(panel)).find((file) => file.path === 'index.html')?.size === '35 B', 20_000))
        await closeFiles(panel)
        check('the task shows the restore as a step', await waitFor(async () => await panel.locator('#messages .task .step[data-kind="restore"]').count() === 1, 20_000))
        await state(check, app, `builtin-agent-workspace-restore-step-${scheme}`, {
          expected: `The agent's page shows the conversation scrolled to its end, under the heading and the buttons "Files", "Conversations" and "New". Under them a shaded bubble, the page's notice, says "Put the workspace back to how it was before step 2 of "Build a small page"." Below it the task's card, with a bar at its left edge, ends with the tail of its second step (the file lines of the list, "read_file: failed" in the error colour with the words that there is no file missing.txt, "edit_file: done" with "Edited index.html (36 bytes).", "search_files: done" with its one match), then "Step 3" with "The files are written.", then a last step labelled "You restored" with the same sentence. The answer "The files are written." follows under it in a shaded bubble labelled "Agent". The text box shows the hint "Write a message" and a filled "Send" button. The top of the card is scrolled out of sight. Nothing overlaps and nothing is cut.`,
          action: 'Confirmed the restore, then went back to the conversation.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })

        // ---- the words after a save as a folder ----
        const folder = pickableDir('orivon-agent-qa-')
        await stubNativeDialogs(app, { open: [folder] })
        await openFiles(panel, 3)
        await panel.locator('#export').click()
        check('the person is told the files were saved', await waitFor(async () => ((await panel.locator('#export-result').textContent()) ?? '') === 'Saved 3 files to the folder you chose.', 30_000))
        await state(check, app, `builtin-agent-workspace-saved-${scheme}`, {
          expected: `The agent's page shows the Files view under a shaded notice that says "Put the workspace back to how it was before step 2 of "Build a small page"." Below it "3 of 100 files, 70 B of 2 MiB", the "Save as a folder" button with a shaded box under it that reads "Saved 3 files to the folder you chose.", the three files (index.html now "35 B") and the checkpoints, newest first: the first is titled "Before a restore" with a gold bar at its left edge, the second "Before step 2 of "Build a small page"", and a third lies below the fold of the list's scroll. Nothing overlaps and nothing is cut.`,
          action: 'Pressed Save as a folder, and the stubbed picker chose an empty folder.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL, ...await whenRects(app, panel)]
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await run?.close().catch(() => {})
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
