// The node's settings in a private window: a private session starts from the profile's own, read from the copy core takes of the package's preference folder, and writes nothing, in
// its own folder or the profile's. Plain files in a temporary profile; the package's door and the registry are not started.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clearNodeSettings, nodeSettings } from '../../../../../main/announce/node-settings-hook.js'
import { PACKAGE_PREFERENCES_DIR } from '../../../../../main/launch/package-preferences.js'
import { createPrivateDir, removePrivateDir } from '../../../../../main/launch/private-session.js'
import { profile } from '../../../../../main/integrations/tests/support.js'
import { NODE_SETTINGS_FILE, installNodeSettings } from '../install-node-settings.js'

afterEach(() => { clearNodeSettings() })

describe('the node\'s settings in a private window', () => {
  /** A profile whose person turned the lookup service Off, and a private session made from it. */
  function privateFromProfileWithLookupOff (): { readonly profileDir: string, readonly sessionDir: string, readonly tmp: string } {
    const profileDir = profile()
    const tmp = profile()
    installNodeSettings({ folder: profileDir, isPrivate: false, log: () => {} }).set('lookupService', false)
    clearNodeSettings()
    return { profileDir, tmp, sessionDir: createPrivateDir(profileDir, profileDir, tmp) }
  }

  it('read the profile\'s own: a lookup service the person switched Off is Off in the private session', () => {
    const { sessionDir, tmp } = privateFromProfileWithLookupOff()
    const settings = installNodeSettings({ folder: sessionDir, isPrivate: true, log: () => {} })
    expect(settings.lookupService()).toBe(false)
    expect(nodeSettings().lookupService(), 'core reads the same').toBe(false)
    removePrivateDir(sessionDir, tmp)
  })

  it('write nothing: a change made in a private window is held for the run, in no file of the session or the profile', () => {
    const { profileDir, sessionDir, tmp } = privateFromProfileWithLookupOff()
    const file = join(profileDir, PACKAGE_PREFERENCES_DIR, NODE_SETTINGS_FILE)
    const held = readFileSync(file, 'utf8')
    const copy = join(sessionDir, PACKAGE_PREFERENCES_DIR, NODE_SETTINGS_FILE)
    const copied = readFileSync(copy, 'utf8')
    const settings = installNodeSettings({ folder: sessionDir, isPrivate: true, log: () => {} })
    expect(settings.set('lookupService', true)).toBe(true)
    expect(settings.set('announce', false)).toBe(true)
    expect(settings.lookupService()).toBe(true)
    expect(readFileSync(file, 'utf8'), 'the profile\'s file is as it was').toBe(held)
    expect(readFileSync(copy, 'utf8'), 'the session\'s copy is as it was').toBe(copied)
    expect(installNodeSettings({ folder: sessionDir, isPrivate: true, log: () => {} }).lookupService(), 'the next private session starts from the profile again').toBe(false)
    removePrivateDir(sessionDir, tmp)
  })

  it('are the defaults when the profile never set one, and a private session creates no file', () => {
    const profileDir = profile()
    const tmp = profile()
    const sessionDir = createPrivateDir(profileDir, profileDir, tmp)
    expect(installNodeSettings({ folder: sessionDir, isPrivate: true, log: () => {} }).lookupService()).toBe(true)
    expect(existsSync(join(sessionDir, PACKAGE_PREFERENCES_DIR, NODE_SETTINGS_FILE))).toBe(false)
    rmSync(tmp, { recursive: true, force: true })
  })
})
