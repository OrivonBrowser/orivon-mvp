// A private window keeps no record of which tunnel the shared key of an earlier build stands for: its copy of the settings names that tunnel by a key it can read itself, and
// where nothing says which one it is the shared key stays, which no tunnel answers to, so the window stops.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ownKeyOf } from '../../route/tunnel-keys.js'
import { readSettingBeforeReady } from '../../settings/settings-file.js'
import { createPrivateDir } from '../private-session.js'

const X = 'integration:https://x.example#tunnel'
const Y = 'integration:https://y.example#tunnel'

let root = ''
let home = ''
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'orivon-private-shared-')); home = join(root, 'home'); mkdirSync(join(home, 'integrations'), { recursive: true }) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

/** The profile: its settings, what its routes file records (left out: a file with no record) and the tunnels its registry lists as on. */
function profile (values: Record<string, unknown>, tunnels: Record<string, string> | undefined, ...on: string[]): void {
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ version: 2, values }))
  writeFileSync(join(home, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [], ...(tunnels === undefined ? {} : { tunnels }) }))
  writeFileSync(join(home, 'integrations', 'installed.json'), JSON.stringify({ version: 1, entries: on.map((principal) => ({ type: 'tunnel', state: 'on', principal })) }))
}

/** The tunnel the private window made from the profile has as its default. */
function kindInside (): string {
  const made = createPrivateDir(home, home, root)
  return readSettingBeforeReady(join(made, 'settings.json'), 'network.route.kind')
}

const WHOLE = { 'network.route.kind': 'integration', 'network.tunnel.everywhere': true, 'appearance.theme': 'dark' }

describe('the tunnel of an earlier build\'s shared key, in a private window', () => {
  it('is the one the profile records, named by its own key, whatever was added since', () => {
    profile(WHOLE, { integration: X }, Y, X)
    expect(kindInside()).toBe(ownKeyOf(X))
  })

  it('is the one that is on where the profile has not recorded it yet, as its next start would', () => {
    profile(WHOLE, undefined, X)
    expect(kindInside()).toBe(ownKeyOf(X))
  })

  it('is no other tunnel where the profile knows of none, or cannot say which', () => {
    profile(WHOLE, { integration: 'integration:none' }, Y)
    expect(kindInside()).toBe('integration')
    profile(WHOLE, {}, Y)
    expect(kindInside()).toBe('integration')
    writeFileSync(join(home, 'routes.json'), 'not json')
    expect(kindInside()).toBe('integration')
  })

  it('leaves every other choice of the copy as it was, and the profile\'s own file untouched', () => {
    profile(WHOLE, { integration: X }, X)
    const made = createPrivateDir(home, home, root)
    const inside = join(made, 'settings.json')
    expect([readSettingBeforeReady(inside, 'network.tunnel.everywhere'), readSettingBeforeReady(inside, 'appearance.theme')]).toEqual([true, 'dark'])
    expect(JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8'))).toEqual({ version: 2, values: WHOLE })
    profile({ 'network.route.kind': 'socks5' }, { integration: X }, X)
    expect(kindInside()).toBe('socks5')
  })
})
