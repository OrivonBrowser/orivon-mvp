// What the first window does about What's new: reads what the profile remembers, decides, and writes the
// version down. Tied to Electron only for the version; the rest is ./whats-new.ts.
import { app } from 'electron'
import { readIntroSeen, readLastRunVersion, rememberRunVersion } from '../shell/intro-state.js'
import { runningRelease } from './running-release.js'
import { decideWhatsNew } from './whats-new.js'

/**
 * Reads what the decision needs and writes nothing, so the start can ask before its window exists. The function it answers writes the version down
 * and says whether the page is to open; the start calls it once the window is made, so a start that never got one keeps the page for the next.
 * Neither throws: a profile that cannot be read costs the page, not the start.
 */
export async function readWhatsNew (userDataDir: string): Promise<() => Promise<boolean>> {
  try {
    const release = runningRelease(app.getVersion())
    const decision = decideWhatsNew({
      current: release.version,
      lastRun: await readLastRunVersion(userDataDir),
      welcomeSeen: await readIntroSeen(userDataDir),
      hasNotes: release.notes !== null
    })
    const { remember, open } = decision
    return async () => {
      if (remember !== undefined) await rememberRunVersion(userDataDir, remember)
      return open
    }
  } catch (error) {
    console.error('[orivon] whats-new: could not decide:', error)
    return async () => false
  }
}
