import { constants, getPriority, setPriority } from 'node:os'

/**
 * Windows hands a low priority on: started by the task scheduler, an updater or a build machine, the browser runs below normal, and so does every process it starts
 * but its pages, which Chromium raises to normal. A page whose threads compute then stands above the browser that serves it, and no tab gets an answer any more.
 * Called before the first of those processes starts. Answers whether the priority was raised.
 */
export function raiseOwnPriority (platform: string = process.platform, os = { getPriority, setPriority }): boolean {
  if (platform !== 'win32') return false
  try {
    if (os.getPriority() <= constants.priority.PRIORITY_NORMAL) return false
    os.setPriority(constants.priority.PRIORITY_NORMAL)
    return true
  } catch {
    // The system said no: the browser runs as it was started.
    return false
  }
}
