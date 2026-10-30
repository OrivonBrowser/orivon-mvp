import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hostFieldsOf, LoadChoicesStore, MAX_CHOICE_ORIGINS, MAX_CONFIRMED_GRANTS, rowKnownIn } from '../load-choices.js'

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

  it('takes the id of an installed source as a row, and a row of the registry only while the registry holds it', () => {
    const installed = 'https://source.example#mirror'
    expect(new LoadChoicesStore(null).setFrom(SITE, installed)).toBe(true)
    const held = new Set(['ipfs-node', installed])
    const store = new LoadChoicesStore(null, (row) => held.has(row))
    expect(store.setFrom(SITE, installed)).toBe(true)
    expect(store.setFrom(SITE, 'swarm-node')).toBe(false)
    expect(store.get(SITE)).toEqual({ from: installed, crossCheck: false })
    held.delete(installed)
    expect(store.get(SITE)).toEqual({ crossCheck: false })
    held.add(installed)
    expect(store.get(SITE)).toEqual({ from: installed, crossCheck: false })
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

describe('rowKnownIn', () => {
  const source = (id: string, order: number) => ({ id, key: 'ipfs', type: 'data-gathering', state: 'on', order, builtIn: id.startsWith('builtin:') })
  const held = [source('builtin:load-ipfs-node', 0), source('builtin:load-https', 1)]

  it('knows the rows of the registry\'s load order, and not a row it does not hold', () => {
    const known = rowKnownIn({ entries: () => held, revocationOf: () => undefined })
    expect(known('ipfs-node')).toBe(true)
    expect(known('https')).toBe(true)
    expect(known('swarm-node')).toBe(false)
  })

  it('does not know a row of a source Orivon turned off', () => {
    const known = rowKnownIn({ entries: () => held, revocationOf: (entry) => entry.id === 'builtin:load-https' ? 'Turned off.' : undefined })
    expect(known('ipfs-node')).toBe(true)
    expect(known('https')).toBe(false)
  })

  it('knows any row id the table can spell until the registry is there', () => {
    const known = rowKnownIn(undefined)
    expect(known('swarm-node')).toBe(true)
    expect(known('not-a-row')).toBe(false)
  })
})

describe('hostFieldsOf', () => {
  it('names only what the person chose', () => {
    expect(hostFieldsOf({ crossCheck: false })).toEqual({})
    expect(hostFieldsOf({ from: 'ipfs-node', crossCheck: false })).toEqual({ loadFrom: 'ipfs-node' })
    expect(hostFieldsOf({ from: 'https', crossCheck: true })).toEqual({ loadFrom: 'https', crossCheck: true })
    expect(hostFieldsOf({ crossCheck: true })).toEqual({ crossCheck: true })
  })

  it('says that a site keeps data only when it does', () => {
    expect(hostFieldsOf({ crossCheck: false, holdsSiteData: true })).toEqual({ holdsSiteData: true })
    expect(hostFieldsOf({ from: 'https', crossCheck: false })).toEqual({ loadFrom: 'https' })
  })
})

describe('the grants a person confirmed for a site', () => {
  const KEY = 'https.connect:["*"]'
  const OTHER = 'secrets:[]'

  it('has none for a site that confirmed none', () => {
    expect(new LoadChoicesStore(null).confirmedGrants(SITE, 'https')).toEqual([])
  })

  it('remembers the keys per site, each once, in the order they were confirmed', () => {
    const store = new LoadChoicesStore(null)
    store.confirmGrants(SITE, [KEY, OTHER], 'https')
    store.confirmGrants(SITE, [KEY], 'https')
    store.confirmGrants('https://other.eth', [OTHER], 'https')
    expect(store.confirmedGrants(SITE, 'https')).toEqual([KEY, OTHER])
    expect(store.confirmedGrants('https://other.eth', 'https')).toEqual([OTHER])
  })

  it('keeps them apart from the source and the cross-check', () => {
    const store = new LoadChoicesStore(null)
    store.confirmGrants(SITE, [KEY], 'https')
    expect(store.get(SITE)).toEqual({ crossCheck: false })
    store.setFrom(SITE, 'swarm-node')
    store.setCrossCheck(SITE, true)
    store.setFrom(SITE, undefined)
    store.setCrossCheck(SITE, false)
    expect(store.confirmedGrants(SITE, 'https')).toEqual([KEY])
    store.forget(SITE)
    expect(store.confirmedGrants(SITE, 'https')).toEqual([KEY])
  })

  it('does not tell a listener, because where the site loads from did not change', () => {
    const store = new LoadChoicesStore(null)
    const heard = vi.fn()
    store.onChange(heard)
    store.confirmGrants(SITE, [KEY], 'https')
    store.forgetConfirmedGrants(SITE)
    expect(heard).not.toHaveBeenCalled()
  })

  it('refuses a key that is not text, is empty or is longer than a grant\'s name can be, and an origin that is not one', () => {
    const store = new LoadChoicesStore(null)
    store.confirmGrants(SITE, ['', 'x'.repeat(2000), 7 as unknown as string, KEY], 'https')
    store.confirmGrants('pick.eth', [KEY], 'https')
    store.confirmGrants('https://pick.eth/page', [KEY], 'https')
    expect(store.confirmedGrants(SITE, 'https')).toEqual([KEY])
    expect(store.confirmedGrants('pick.eth', 'https')).toEqual([])
    expect(store.confirmedGrants('https://pick.eth/page', 'https')).toEqual([])
  })

  it('keeps the newest keys past the cap', () => {
    const store = new LoadChoicesStore(null)
    const keys = Array.from({ length: MAX_CONFIRMED_GRANTS + 3 }, (_, index) => `fs:["${String(index)}"]`)
    store.confirmGrants(SITE, keys, 'https')
    const kept = store.confirmedGrants(SITE, 'https')
    expect(kept).toHaveLength(MAX_CONFIRMED_GRANTS)
    expect(kept[0]).toBe(keys[3])
    expect(kept[kept.length - 1]).toBe(keys[keys.length - 1])
    store.confirmGrants(SITE, ['fs:["later"]'], 'https')
    expect(store.confirmedGrants(SITE, 'https')).toHaveLength(MAX_CONFIRMED_GRANTS)
    expect(store.confirmedGrants(SITE, 'https')).not.toContain(keys[3])
  })

  it('forgets one site, and no other', () => {
    const store = new LoadChoicesStore(null)
    store.confirmGrants(SITE, [KEY], 'https')
    store.confirmGrants('https://other.eth', [KEY], 'https')
    store.setFrom(SITE, 'swarm-node')
    store.forgetConfirmedGrants(SITE)
    expect(store.confirmedGrants(SITE, 'https')).toEqual([])
    expect(store.get(SITE).from).toBe('swarm-node')
    expect(store.confirmedGrants('https://other.eth', 'https')).toEqual([KEY])
  })

  it('is forgotten with everything else by forgetAll, a site that chose no source included', () => {
    const store = new LoadChoicesStore(null)
    store.confirmGrants(SITE, [KEY], 'https')
    store.setFrom('https://other.eth', 'https')
    store.forgetAll()
    expect(store.confirmedGrants(SITE, 'https')).toEqual([])
  })

  it('survives a restart in the file, which names a site with only keys', async () => {
    const file = tempFile()
    const store = new LoadChoicesStore(file)
    store.confirmGrants(SITE, [KEY, OTHER], 'https')
    store.setFrom('https://other.eth', 'https')
    await store.flush()
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, sites: { [SITE]: { confirmedGrants: [`https ${KEY}`, `https ${OTHER}`] }, 'https://other.eth': { from: 'https' } } })
    expect(new LoadChoicesStore(file).confirmedGrants(SITE, 'https')).toEqual([KEY, OTHER])
  })

  it('writes the forgetting, so a forgotten site stays forgotten', async () => {
    const file = tempFile()
    const store = new LoadChoicesStore(file)
    store.confirmGrants(SITE, [KEY], 'https')
    store.setFrom(SITE, 'swarm-node')
    await store.flush()
    store.forgetConfirmedGrants(SITE)
    await store.flush()
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, sites: { [SITE]: { from: 'swarm-node' } } })
    store.forgetAll()
    await store.flush()
    expect(new LoadChoicesStore(file).confirmedGrants(SITE, 'https')).toEqual([])
  })

  it('reads a file from before keys were kept as none', () => {
    const file = tempFile(JSON.stringify({ version: 1, sites: { [SITE]: { from: 'swarm-node' } } }))
    const store = new LoadChoicesStore(file)
    expect(store.confirmedGrants(SITE, 'https')).toEqual([])
    expect(store.get(SITE).from).toBe('swarm-node')
  })

  it('keeps what this build would write and drops the rest of a file the person edited', () => {
    const file = tempFile(JSON.stringify({
      version: 1,
      sites: {
        [SITE]: { confirmedGrants: [`https ${KEY}`, `https ${KEY}`, 7, '', 'x'.repeat(2000), `https ${'x'.repeat(2000)}`, `ftp ${KEY}`, KEY, `http ${OTHER}`] },
        'https://notalist.eth': { from: 'https', confirmedGrants: 'secrets:[]' },
        'https://empty.eth': { confirmedGrants: [] },
        'not an origin': { confirmedGrants: [`https ${KEY}`] }
      }
    }))
    const store = new LoadChoicesStore(file)
    expect(store.confirmedGrants(SITE, 'https')).toEqual([KEY])
    expect(store.confirmedGrants(SITE, 'http')).toEqual([OTHER])
    expect(store.confirmedGrants('https://notalist.eth', 'https')).toEqual([])
    expect(store.get('https://notalist.eth').from).toBe('https')
    expect(store.confirmedGrants('https://empty.eth', 'https')).toEqual([])
    expect(store.confirmedGrants('not an origin', 'https')).toEqual([])
  })

  it('cuts a file that holds more than the cap to the newest', () => {
    const keys = Array.from({ length: MAX_CONFIRMED_GRANTS + 2 }, (_, index) => `fs:["${String(index)}"]`)
    const store = new LoadChoicesStore(tempFile(JSON.stringify({ version: 1, sites: { [SITE]: { confirmedGrants: keys.map((key) => `https ${key}`) } } })))
    expect(store.confirmedGrants(SITE, 'https')).toEqual(keys.slice(2))
  })

  it('keeps them in memory only, and writes no file, in a private session', async () => {
    const store = new LoadChoicesStore(null)
    store.confirmGrants(SITE, [KEY], 'https')
    await store.flush()
    expect(store.persistent).toBe(false)
    expect(store.confirmedGrants(SITE, 'https')).toEqual([KEY])
  })

  it('keeps a confirmation for a load an Ethereum node pointed at apart from the two web transports, and reads it back from the file', async () => {
    const file = tempFile()
    const store = new LoadChoicesStore(file)
    store.confirmGrants(SITE, [KEY], 'node')
    store.confirmGrants(SITE, [OTHER], 'https')
    await store.flush()
    expect(store.confirmedGrants(SITE, 'node')).toEqual([KEY])
    expect(store.confirmedGrants(SITE, 'https')).toEqual([OTHER])
    expect(store.confirmedGrants(SITE, 'http')).toEqual([])
    const again = new LoadChoicesStore(file)
    expect(again.confirmedGrants(SITE, 'node')).toEqual([KEY])
    expect(again.confirmedGrants(SITE, 'https')).toEqual([OTHER])
  })

  it('keeps a confirmation for the transport it was given over, and none covers the other', () => {
    const store = new LoadChoicesStore(null)
    store.confirmGrants(SITE, [KEY, OTHER], 'https')
    store.confirmGrants(SITE, [OTHER], 'http')
    expect(store.confirmedGrants(SITE, 'https')).toEqual([KEY, OTHER])
    expect(store.confirmedGrants(SITE, 'http')).toEqual([OTHER])
    store.confirmGrants('https://other.eth', [KEY], 'http')
    expect(store.confirmedGrants('https://other.eth', 'https')).toEqual([])
    expect(store.confirmedGrants('https://other.eth', 'http')).toEqual([KEY])
  })

  it('refuses a transport that is neither https nor http', () => {
    const store = new LoadChoicesStore(null)
    store.confirmGrants(SITE, [KEY], 'ftp' as never)
    expect(store.confirmedGrants(SITE, 'https')).toEqual([])
    expect(store.confirmedGrants(SITE, 'http')).toEqual([])
  })

  it('writes each key with its transport, and reads both back', async () => {
    const file = tempFile()
    const store = new LoadChoicesStore(file)
    store.confirmGrants(SITE, [KEY], 'http')
    store.confirmGrants(SITE, [KEY], 'https')
    await store.flush()
    expect(JSON.parse(readFileSync(file, 'utf8')).sites[SITE].confirmedGrants).toEqual([`http ${KEY}`, `https ${KEY}`])
    const reopened = new LoadChoicesStore(file)
    expect(reopened.confirmedGrants(SITE, 'http')).toEqual([KEY])
    expect(reopened.confirmedGrants(SITE, 'https')).toEqual([KEY])
  })

  it('reads a key written without a transport as none, so it is asked about again', () => {
    const store = new LoadChoicesStore(tempFile(JSON.stringify({ version: 1, sites: { [SITE]: { from: 'https', confirmedGrants: [KEY, OTHER] } } })))
    expect(store.confirmedGrants(SITE, 'https')).toEqual([])
    expect(store.confirmedGrants(SITE, 'http')).toEqual([])
    expect(store.get(SITE).from).toBe('https')
  })

  describe('keeping only the confirmations whose grant is still held', () => {
    it('forgets a confirmation whose grant is no longer held, over every transport, and keeps the rest', () => {
      const store = new LoadChoicesStore(null)
      store.confirmGrants(SITE, [KEY, OTHER], 'https')
      store.confirmGrants(SITE, [KEY], 'http')
      store.retainConfirmedGrants(SITE, [OTHER])
      expect(store.confirmedGrants(SITE, 'https')).toEqual([OTHER])
      expect(store.confirmedGrants(SITE, 'http')).toEqual([])
    })

    it('leaves the source and the cross-check, forgets the entry when nothing is held, and touches no other site', () => {
      const store = new LoadChoicesStore(null)
      store.confirmGrants(SITE, [KEY], 'https')
      store.confirmGrants('https://other.eth', [KEY], 'https')
      store.setFrom(SITE, 'swarm-node')
      store.retainConfirmedGrants(SITE, [])
      expect(store.confirmedGrants(SITE, 'https')).toEqual([])
      expect(store.get(SITE).from).toBe('swarm-node')
      expect(store.confirmedGrants('https://other.eth', 'https')).toEqual([KEY])
    })

    it('changes nothing for a site that confirmed nothing, tells no listener and writes nothing when nothing was dropped', async () => {
      const file = tempFile()
      const store = new LoadChoicesStore(file)
      const heard = vi.fn()
      store.onChange(heard)
      store.retainConfirmedGrants(SITE, [])
      store.confirmGrants(SITE, [KEY], 'https')
      await store.flush()
      rmSync(file)
      store.retainConfirmedGrants(SITE, [KEY, OTHER])
      await store.flush()
      expect(existsSync(file)).toBe(false)
      expect(store.confirmedGrants(SITE, 'https')).toEqual([KEY])
      expect(heard).not.toHaveBeenCalled()
    })

    it('writes what it dropped, so the grant given again is asked about after a restart', async () => {
      const file = tempFile()
      const store = new LoadChoicesStore(file)
      store.confirmGrants(SITE, [KEY], 'https')
      store.setFrom('https://other.eth', 'https')
      await store.flush()
      store.retainConfirmedGrants(SITE, [])
      await store.flush()
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, sites: { 'https://other.eth': { from: 'https' } } })
    })
  })

  it('forgets the origin written longest ago past the cap of origins, one with only keys included', () => {
    const store = new LoadChoicesStore(null)
    for (let index = 0; index <= MAX_CHOICE_ORIGINS; index++) store.confirmGrants(`https://s${String(index)}.eth`, [KEY], 'https')
    expect(store.confirmedGrants('https://s0.eth', 'https')).toEqual([])
    expect(store.confirmedGrants('https://s1.eth', 'https')).toEqual([KEY])
  })
})
