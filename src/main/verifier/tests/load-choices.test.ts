import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hostFieldsOf, LoadChoicesStore, MAX_CHOICE_ORIGINS } from '../load-choices.js'

const dirs: string[] = []
function tempFile (contents?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-load-choices-'))
  dirs.push(dir)
  const file = join(dir, 'verifier', 'load-choices.json')
  if (contents !== undefined) {
    writeFileSync(join(dir, 'f.json'), contents)
    return join(dir, 'f.json')
  }
  return file
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const SITE = 'https://pick.eth'

describe('LoadChoicesStore', () => {
  it('gives a site with no choice no source and no cross-check', () => {
    expect(new LoadChoicesStore(null).get(SITE)).toEqual({ crossCheck: false })
  })

  it('remembers the source and the cross-check per site, each apart from the other', () => {
    const store = new LoadChoicesStore(null)
    expect(store.setFrom(SITE, 'swarm-node')).toBe(true)
    expect(store.get(SITE)).toEqual({ from: 'swarm-node', crossCheck: false })
    expect(store.setCrossCheck(SITE, true)).toBe(true)
    expect(store.get(SITE)).toEqual({ from: 'swarm-node', crossCheck: true })
    store.setFrom(SITE, undefined)
    expect(store.get(SITE)).toEqual({ crossCheck: true })
    store.setCrossCheck(SITE, false)
    expect(store.get(SITE)).toEqual({ crossCheck: false })
    expect(store.get('https://other.eth')).toEqual({ crossCheck: false })
  })

  it('refuses a row that is not one of the table, and an origin that is not one', () => {
    const store = new LoadChoicesStore(null)
    expect(store.setFrom(SITE, 'my-own-server')).toBe(false)
    expect(store.setFrom('pick.eth', 'ipfs-node')).toBe(false)
    expect(store.setFrom('https://pick.eth/page', 'ipfs-node')).toBe(false)
    expect(store.setCrossCheck('not a url', true)).toBe(false)
    expect(store.get(SITE)).toEqual({ crossCheck: false })
  })

  it('forgets one site, or all of them, and says so to a listener', () => {
    const store = new LoadChoicesStore(null)
    const heard: Array<string | null> = []
    const stop = store.onChange((origin) => heard.push(origin))
    store.setFrom(SITE, 'ipfs-gateways')
    store.setCrossCheck('https://other.eth', true)
    store.forget(SITE)
    expect(store.get(SITE)).toEqual({ crossCheck: false })
    expect(store.get('https://other.eth').crossCheck).toBe(true)
    store.forgetAll()
    expect(store.get('https://other.eth').crossCheck).toBe(false)
    expect(heard).toEqual([SITE, 'https://other.eth', SITE, null])
    stop()
    store.setFrom(SITE, 'https')
    expect(heard).toHaveLength(4)
  })

  it('says nothing when nothing changed', () => {
    const store = new LoadChoicesStore(null)
    const heard = vi.fn()
    store.onChange(heard)
    store.forget(SITE)
    store.forgetAll()
    store.setFrom(SITE, undefined)
    store.setCrossCheck(SITE, false)
    expect(heard).not.toHaveBeenCalled()
  })

  it('keeps in memory only, and writes no file, when it has no path', async () => {
    const store = new LoadChoicesStore(null)
    store.setFrom(SITE, 'ipfs-node')
    await store.flush()
    expect(store.persistent).toBe(false)
  })

  it('survives a restart, from the file it wrote', async () => {
    const file = tempFile()
    const store = new LoadChoicesStore(file)
    store.setFrom(SITE, 'swarm-node')
    store.setCrossCheck(SITE, true)
    store.setFrom('https://gone.eth', 'https')
    store.forget('https://gone.eth')
    await store.flush()
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, sites: { [SITE]: { from: 'swarm-node', crossCheck: true } } })
    expect(new LoadChoicesStore(file).get(SITE)).toEqual({ from: 'swarm-node', crossCheck: true })
  })

  it('writes the forgetting too, so a deleted site stays forgotten', async () => {
    const file = tempFile()
    const store = new LoadChoicesStore(file)
    store.setFrom(SITE, 'swarm-node')
    await store.flush()
    store.forgetAll()
    await store.flush()
    expect(new LoadChoicesStore(file).get(SITE)).toEqual({ crossCheck: false })
    expect(existsSync(file)).toBe(true)
  })

  it('forgets the origin written longest ago past the cap', () => {
    const store = new LoadChoicesStore(null)
    for (let index = 0; index <= MAX_CHOICE_ORIGINS; index++) store.setFrom(`https://s${String(index)}.eth`, 'https')
    expect(store.get('https://s0.eth').from).toBeUndefined()
    expect(store.get('https://s1.eth').from).toBe('https')
    expect(store.get(`https://s${String(MAX_CHOICE_ORIGINS)}.eth`).from).toBe('https')
  })

  describe('a file the person may have edited', () => {
    it.each([
      ['not JSON', '{'],
      ['another version', JSON.stringify({ version: 2, sites: { [SITE]: { from: 'https' } } })],
      ['no sites', JSON.stringify({ version: 1 })],
      ['sites as a list', JSON.stringify({ version: 1, sites: [] })]
    ])('starts empty from %s', (_name, contents) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      expect(new LoadChoicesStore(tempFile(contents)).get(SITE)).toEqual({ crossCheck: false })
    })

    it('starts empty from a missing file', () => {
      expect(new LoadChoicesStore(join(tmpdir(), 'orivon-no-such-dir', 'load-choices.json')).get(SITE)).toEqual({ crossCheck: false })
    })

    it('keeps what this build would write and drops the rest', () => {
      const file = tempFile(JSON.stringify({
        version: 1,
        sites: {
          [SITE]: { from: 'swarm-node', crossCheck: true },
          'https://badrow.eth': { from: 'my-server', crossCheck: true },
          'https://empty.eth': {},
          'https://falsy.eth': { crossCheck: false },
          'not an origin': { from: 'https' },
          'https://path.eth/x': { from: 'https' },
          'https://list.eth': []
        }
      }))
      const store = new LoadChoicesStore(file)
      expect(store.get(SITE)).toEqual({ from: 'swarm-node', crossCheck: true })
      expect(store.get('https://badrow.eth')).toEqual({ crossCheck: true })
      for (const dropped of ['https://empty.eth', 'https://falsy.eth', 'https://path.eth', 'https://list.eth']) expect(store.get(dropped)).toEqual({ crossCheck: false })
    })
  })
})

describe('hostFieldsOf', () => {
  it('names only what the person chose', () => {
    expect(hostFieldsOf({ crossCheck: false })).toEqual({})
    expect(hostFieldsOf({ from: 'ipfs-node', crossCheck: false })).toEqual({ loadFrom: 'ipfs-node' })
    expect(hostFieldsOf({ from: 'https', crossCheck: true })).toEqual({ loadFrom: 'https', crossCheck: true })
    expect(hostFieldsOf({ crossCheck: true })).toEqual({ crossCheck: true })
  })
})
