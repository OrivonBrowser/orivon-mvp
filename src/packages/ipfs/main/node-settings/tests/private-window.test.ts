// The node's settings in a private window: a private session starts from the profile's own, read from the copy core takes of the package's preference folder, and writes nothing, in
// its own folder or the profile's. Plain files in a temporary profile; the package's door and the registry are not started.
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clearNodeSettings, nodeSettings } from '../../../../../main/announce/node-settings-hook.js'
import { PACKAGE_PREFERENCES_DIR } from '../../../../../main/launch/package-preferences.js'
import { createPrivateDir, removePrivateDir } from '../../../../../main/launch/private-session.js'
import { profile } from '../../../../../main/integrations/tests/support.js'
import { preferenceFilesOf } from '../../../../../main/preinstalled/preference-files.js'
import { NODE_SETTINGS_FILE, installNodeSettings } from '../install-node-settings.js'
import { valuesOfFile } from '../node-settings.js'

afterEach(() => { clearNodeSettings() })

describe('the node\'s settings in a private window', () => {
  /** A profile whose person turned the lookup service Off, and a private session made from it. */
  function privateFromProfileWithLookupOff (): { readonly profileDir: string, readonly sessionDir: string, readonly tmp: string } {
    const profileDir = profile()
    const tmp = profile()
    installNodeSettings({ folder: profileDir, isPrivate: false, log: () => {} }).set('lookupService', false)
    clearNodeSettings()
    return { profileDir, tmp, sessionDir: createPrivateDir(profileDir, profileDir, tmp, undefined, preferenceFilesOf()) }
  }

  it('read the profile\'s own: a lookup service the person switched Off is Off in the private session', () => {
    const { sessionDir, tmp } = privateFromProfileWithLookupOff()
    const settings = installNodeSettings({ folder: sessionDir, isPrivate: true, tmp, log: () => {} })
    expect(settings.lookupService()).toBe(false)
    expect(nodeSettings().lookupService(), 'core reads the same').toBe(false)
    removePrivateDir(sessionDir, tmp)
  })

  it('write nothing to the profile: a change made in a private window is kept in that session\'s own copy, and the profile\'s file is as it was', () => {
    const { profileDir, sessionDir, tmp } = privateFromProfileWithLookupOff()
    const file = join(profileDir, PACKAGE_PREFERENCES_DIR, NODE_SETTINGS_FILE)
    const held = readFileSync(file, 'utf8')
    const copy = join(sessionDir, PACKAGE_PREFERENCES_DIR, NODE_SETTINGS_FILE)
    const settings = installNodeSettings({ folder: sessionDir, isPrivate: true, tmp, log: () => {} })
    expect(settings.set('lookupService', true)).toBe(true)
    expect(settings.set('announce', false)).toBe(true)
    expect(settings.lookupService()).toBe(true)
    expect(readFileSync(file, 'utf8'), 'the profile\'s file is as it was').toBe(held)
    expect(valuesOfFile(readFileSync(copy, 'utf8')), 'the session\'s own copy holds the change').toEqual({ lookupService: true, keepAnnounced: false })
    const next = createPrivateDir(profileDir, profileDir, tmp, undefined, preferenceFilesOf())
    expect(installNodeSettings({ folder: next, isPrivate: true, tmp, log: () => {} }).lookupService(), 'the next private session started from the profile starts from the profile again').toBe(false)
    removePrivateDir(sessionDir, tmp)
    removePrivateDir(next, tmp)
  })

  it('pass on to a private session started from a private window what that window holds: a lookup service switched Off there is Off in the next', () => {
    const profileDir = profile()
    const tmp = profile()
    const first = createPrivateDir(profileDir, profileDir, tmp, undefined, preferenceFilesOf())
    installNodeSettings({ folder: first, isPrivate: true, tmp, log: () => {} }).set('lookupService', false)
    clearNodeSettings()
    const second = createPrivateDir(first, profileDir, tmp, undefined, preferenceFilesOf())
    expect(installNodeSettings({ folder: second, isPrivate: true, tmp, log: () => {} }).lookupService()).toBe(false)
    expect(existsSync(join(profileDir, PACKAGE_PREFERENCES_DIR)), 'nothing reached the profile').toBe(false)
    removePrivateDir(first, tmp)
    removePrivateDir(second, tmp)
  })

  it('write only in a private session\'s own directory: handed the profile\'s folder, a private session holds its changes in memory', () => {
    const profileDir = profile()
    const settings = installNodeSettings({ folder: profileDir, isPrivate: true, log: () => {} })
    expect(settings.set('lookupService', false)).toBe(true)
    expect(settings.lookupService()).toBe(false)
    expect(existsSync(join(profileDir, PACKAGE_PREFERENCES_DIR)), 'the profile\'s folder was not written').toBe(false)
  })

  it('write only in a directory made as a private session\'s: one named like it and kept elsewhere holds its changes in memory', () => {
    const lookalike = join(profile(), 'orivon-private-abc123')
    mkdirSync(lookalike)
    const settings = installNodeSettings({ folder: lookalike, isPrivate: true, log: () => {} })
    expect(settings.set('lookupService', false)).toBe(true)
    expect(settings.lookupService()).toBe(false)
    expect(existsSync(join(lookalike, PACKAGE_PREFERENCES_DIR)), 'nothing was written there').toBe(false)
  })

  it('are the defaults when the profile never set one, and a private session creates no file', () => {
    const profileDir = profile()
    const tmp = profile()
    const sessionDir = createPrivateDir(profileDir, profileDir, tmp, undefined, preferenceFilesOf())
    expect(installNodeSettings({ folder: sessionDir, isPrivate: true, tmp, log: () => {} }).lookupService()).toBe(true)
    expect(existsSync(join(sessionDir, PACKAGE_PREFERENCES_DIR, NODE_SETTINGS_FILE))).toBe(false)
    rmSync(tmp, { recursive: true, force: true })
  })
})
