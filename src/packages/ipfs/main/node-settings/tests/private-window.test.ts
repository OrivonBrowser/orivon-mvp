// The node's settings in a private window: a private session starts from the profile's own, read from the copy core takes of the package's preference folder, and writes nothing, in
// its own folder or the profile's. Plain files in a temporary profile; the package's door and the registry are not started.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PACKAGE_PREFERENCES_DIR } from '../../../../../main/launch/package-preferences.js'
import { createPrivateDir, removePrivateDir } from '../../../../../main/launch/private-session.js'
import { profile } from '../../../../../main/integrations/tests/support.js'
import { preferenceFilesOf } from '../../../../../main/preinstalled/preference-files.js'
import { NODE_SETTINGS_FILE, installNodeSettings } from '../install-node-settings.js'
import { valuesOfFile } from '../node-settings.js'

describe('the node\'s settings in a private window', () => {
  /** A profile whose person turned the lookup service Off, and a private session made from it. */
  function privateFromProfileWithLookupOff (): { readonly profileDir: string, readonly sessionDir: string, readonly tmp: string } {
    const profileDir = profile()
    const tmp = profile()
    installNodeSettings({ folder: profileDir, isPrivate: false, log: () => {} }).set('lookupService', false)
    return { profileDir, tmp, sessionDir: createPrivateDir(profileDir, profileDir, tmp, undefined, preferenceFilesOf()) }
  }

  it('read the profile\'s own: a lookup service the person switched Off is Off in the private session', () => {
    const { sessionDir, tmp } = privateFromProfileWithLookupOff()
    const settings = installNodeSettings({ folder: sessionDir, isPrivate: true, tmp, log: () => {} })
    expect(settings.lookupService()).toBe(false)
    removePrivateDir(sessionDir, tmp)
  })

  it('read an earlier version\'s Off from the browser\'s settings for the run, and move nothing: the earlier value is only read, and nothing is written', () => {
    const profileDir = profile()
    const tmp = profile()
    const sessionDir = createPrivateDir(profileDir, profileDir, tmp, undefined, preferenceFilesOf())
    const asked: string[] = []
    const earlier = (key: string): unknown => { asked.push(key); return key === 'web3.ipfsLookupService' ? false : undefined }
    const settings = installNodeSettings({ folder: sessionDir, isPrivate: true, tmp, log: () => {}, earlier })
    expect(settings.lookupService(), 'the profile\'s earlier Off stands before the page has told anything').toBe(false)
    expect(asked).toContain('web3.ipfsLookupService')
    expect(existsSync(join(sessionDir, PACKAGE_PREFERENCES_DIR)), 'reading wrote nothing, not even in the session\'s own directory').toBe(false)
    expect(existsSync(join(profileDir, PACKAGE_PREFERENCES_DIR)), 'nothing reached the profile').toBe(false)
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

  it('write only in the directory that was judged: a path through a link and back, or a link in the directory\'s place, holds its changes in memory and writes nowhere', () => {
    const profileDir = profile()
    const tmp = profile()
    const sessionDir = createPrivateDir(profileDir, profileDir, tmp, undefined, preferenceFilesOf())
    const elsewhere = profile()
    symlinkSync(elsewhere, join(sessionDir, 'x'))
    const through = installNodeSettings({ folder: `${sessionDir}${sep}x${sep}..`, isPrivate: true, tmp, log: () => {} })
    expect(through.set('lookupService', false)).toBe(true)
    expect(through.lookupService()).toBe(false)
    expect(existsSync(join(sessionDir, PACKAGE_PREFERENCES_DIR, NODE_SETTINGS_FILE)), 'the session\'s own file was not written').toBe(false)
    expect(readdirSync(elsewhere), 'nothing was written where the link leads').toEqual([])

    const linked = join(tmp, 'orivon-private-abc124')
    symlinkSync(elsewhere, linked)
    const inPlace = installNodeSettings({ folder: linked, isPrivate: true, tmp, log: () => {} })
    expect(inPlace.set('lookupService', false)).toBe(true)
    expect(readdirSync(elsewhere), 'nothing was written where the link in its place leads').toEqual([])

    const trailing = installNodeSettings({ folder: `${sessionDir}${sep}`, isPrivate: true, tmp, log: () => {} })
    expect(trailing.set('lookupService', false)).toBe(true)
    expect(existsSync(join(sessionDir, PACKAGE_PREFERENCES_DIR, NODE_SETTINGS_FILE)), 'the directory itself, named with a trailing separator, is written').toBe(true)
    removePrivateDir(sessionDir, tmp)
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
