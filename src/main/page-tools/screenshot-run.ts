// Taking a screenshot and putting it where the person chose: the clipboard or a PNG file.
import { join } from 'node:path'
import type { ShellWindow } from '../shell/window-registry.js'
import type { PageToolDeps } from './deps.js'
import { baseName, screenshotName, pathToWrite } from './file-names.js'
import { captureFullPage, captureVisible } from './screenshot.js'
import type { CaptureContents } from './screenshot.js'
import { showFailure, showToast } from './toast.js'
import { withTimeout } from './with-timeout.js'

export type ShotArea = 'visible' | 'full'
export type ShotTarget = 'copy' | 'save'

/** The clipboard may never answer on a machine with no display server to hold it. */
const COPY_MS = 2000

export async function takeScreenshot (window: ShellWindow, wc: CaptureContents, choice: { area: ShotArea, to: ShotTarget }, deps: PageToolDeps): Promise<void> {
  let shot: Awaited<ReturnType<typeof captureVisible>>
  try {
    shot = choice.area === 'full' ? await captureFullPage(wc, deps.displayScale(window.window)) : await captureVisible(wc, deps.wait)
  } catch (error) {
    console.error('[page-tools] the screenshot failed', error)
    showFailure(window, 'shotFailed', error)
    return
  }
  if (choice.to === 'copy') {
    try {
      await withTimeout(deps.copyImage(shot.png), COPY_MS, 'the clipboard')
      showToast(window, 'copied')
    } catch (error) {
      console.error('[page-tools] copying the screenshot failed', error)
      showFailure(window, 'copyFailed', error)
    }
    return
  }
  let chosen: string | undefined
  try {
    chosen = await deps.pickSave(window.window, {
      title: 'Save screenshot',
      defaultPath: join(deps.downloadsDir(), screenshotName(deps.now())),
      filters: [{ name: 'PNG image', extensions: ['png'] }]
    })
  } catch (error) {
    // A window closed under the dialog, or a dialog that could not open.
    console.error('[page-tools] the save dialog failed', error)
    showFailure(window, 'shotFailed', error)
    return
  }
  if (chosen === undefined) return
  const path = pathToWrite(chosen, 'png', deps.exists)
  try {
    await deps.writeFile(path, shot.png)
    if (shot.truncated) showToast(window, 'longPage')
    else showToast(window, 'saved', baseName(path), path)
  } catch (error) {
    console.error('[page-tools] writing the screenshot failed', error)
    showFailure(window, 'shotFailed', error)
  }
}
