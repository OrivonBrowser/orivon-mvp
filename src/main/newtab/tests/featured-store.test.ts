import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FeaturedStore } from '../featured-store.js'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-featured-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const arrangement = { dock: [{ app: 'explore' }], home: [{ app: 'asgardex', x: -3, y: 1 }], hidden: ['thelounge'] }

describe('FeaturedStore', () => {
  it('keeps what the person arranged, and that an app was given, across a restart', () => {
    const file = join(dir, 'new-tab.json')
    const first = new FeaturedStore(file)
    expect(first.setNewcomerPin('ipfs://asgardex.orivonstack.eth')).toBe(true)
    first.arrange(arrangement)
    const second = new FeaturedStore(file)
    expect(second.get()).toMatchObject({ newcomerPin: 'asgardex', ...arrangement })
    expect(second.setNewcomerPin('webtorrent')).toBe(false)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1, given: true, ...arrangement })
  })

  it('tells of a change once, and of one that changes nothing not at all', () => {
    const store = new FeaturedStore(null)
    const heard = vi.fn()
    store.onChange(heard)
    store.arrange(arrangement)
    store.arrange({ ...arrangement })
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('starts empty when the file is missing or damaged', () => {
    expect(new FeaturedStore(join(dir, 'none.json')).get().newcomerPin).toBeNull()
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
    writeFileSync(join(dir, 'bad.json'), '{"version":1,')
    expect(new FeaturedStore(join(dir, 'bad.json')).get()).toMatchObject({ dock: null, home: [] })
    quiet.mockRestore()
  })

  it('writes no file for a private session', () => {
    const store = new FeaturedStore(null)
    store.setNewcomerPin('explore')
    store.arrange(arrangement)
    expect(store.get()).toMatchObject({ newcomerPin: 'explore', hidden: ['thelounge'] })
  })
})
