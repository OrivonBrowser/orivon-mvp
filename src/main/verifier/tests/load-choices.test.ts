import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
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
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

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
      ['not JSON', '{', false],
      ['another version', JSON.stringify({ version: 2, sites: { [SITE]: { from: 'https' } } }), true],
      ['no sites', JSON.stringify({ version: 1 }), true],
      ['sites as a list', JSON.stringify({ version: 1, sites: [] }), true]
    ])('starts with no choice from %s, and compares the sources when the file is left as it is', (_name, contents, doubt) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      expect(new LoadChoicesStore(tempFile(contents)).get(SITE)).toEqual({ crossCheck: doubt })
    })

    it('starts empty from a missing file', () => {
      expect(new LoadChoicesStore(join(tmpdir(), 'orivon-no-such-dir', 'load-choices.json')).get(SITE)).toEqual({ crossCheck: false })
    })

    it('reads what this build would write, and nothing else', () => {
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

  it('reads what this build would write of a file the person edited, and nothing else', () => {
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

describe('an entry this build cannot read', () => {
  /** What a newer build or a hand edit could have left: spaced, numbered and escaped as JSON.stringify never writes it. */
  const FUTURE = '{ "from": {"kind": "node",  "n": 1.0}, "s": "\\u00e9" }'
  const textOf = (file: string): string => readFileSync(file, 'utf8')
  const quiet = (): void => {}
  const open = (file: string): LoadChoicesStore => new LoadChoicesStore(file, undefined, quiet)

  it('is in the file byte for byte after readable choices are made, forgotten and saved', async () => {
    const file = tempFile(`{"version":1,"sites":{"${SITE}":{"from":"swarm-node"},"https://future.eth":${FUTURE},"https://b.eth":{"crossCheck":true}}}`)
    const store = open(file)
    store.setFrom('https://c.eth', 'https')
    store.setCrossCheck(SITE, true)
    store.confirmGrants('https://b.eth', ['fs:[]'], 'https')
    store.forget('https://c.eth')
    await store.flush()
    expect(textOf(file)).toContain(`"https://future.eth":${FUTURE}`)
    expect(JSON.parse(textOf(file))).toMatchObject({ sites: { [SITE]: { from: 'swarm-node', crossCheck: true }, 'https://b.eth': { crossCheck: true, confirmedGrants: ['https fs:[]'] } } })
    expect(Object.keys((JSON.parse(textOf(file)) as { sites: object }).sites)).toEqual(['https://future.eth', SITE, 'https://b.eth'])
    const next = open(file)
    expect(next.get(SITE)).toEqual({ from: 'swarm-node', crossCheck: true })
    expect(next.get('https://b.eth')).toEqual({ crossCheck: true })
  })

  it('loads nothing, and the site follows the person\'s order, while the file keeps it when a choice is made beside it', async () => {
    const file = tempFile(`{"version":1,"sites":{"https://future.eth":${FUTURE},"https://num.eth":5,"https://list.eth":[1]}}`)
    const before = textOf(file)
    const store = open(file)
    for (const origin of ['https://future.eth', 'https://num.eth', 'https://list.eth']) {
      expect(store.get(origin)).toEqual({ crossCheck: false })
      expect(store.confirmedGrants(origin, 'https')).toEqual([])
    }
    expect(textOf(file)).toBe(before)
    store.setFrom('https://other.eth', 'https')
    await store.flush()
    expect(textOf(file)).toBe(`{"version":1,"sites":{"https://future.eth":${FUTURE},"https://num.eth":5,"https://list.eth":[1],"https://other.eth":{"from":"https"}}}`)
  })

  it('keeps an entry of an origin that is none, one that is no object, and the origins past the room it has', async () => {
    const sites = Array.from({ length: MAX_CHOICE_ORIGINS + 2 }, (_, index) => `"https://s${String(index)}.eth":{"from":"https"}`)
    const odd = '"not an origin": {"from":"https"},"https://path.eth/x":{"from":"https"},"https://list.eth":[ ],"https://nul.eth":null'
    const file = tempFile(`{"version":1,"sites":{${odd},${sites.join(',')}}}`)
    const store = open(file)
    expect(store.get('https://s0.eth').from).toBeUndefined()
    expect(store.get('https://s2.eth').from).toBe('https')
    store.setFrom('https://new.eth', 'https')
    await store.flush()
    const text = textOf(file)
    for (const kept of ['"not an origin": {"from":"https"}'.replace(': ', ':'), '"https://path.eth/x":{"from":"https"}', '"https://list.eth":[ ]', '"https://nul.eth":null', '"https://s0.eth":{"from":"https"}', '"https://s1.eth":{"from":"https"}']) expect(text).toContain(kept)
    expect(Object.keys((JSON.parse(text) as { sites: object }).sites)).toHaveLength(4 + 2 + MAX_CHOICE_ORIGINS)
  })

  it('keeps the members of an entry it reads that it does not know, and of the file, through the writes that are not the choice they belong to', async () => {
    const file = tempFile(`{"version":1,"future":{"n":1.0},"sites":{"${SITE}":{"from":"https","mode": {"a":1.0},"crossCheck":true}},"also":2}`)
    const store = open(file)
    store.confirmGrants(SITE, ['fs:[]'], 'https')
    store.setFrom('https://other.eth', 'swarm-node')
    await store.flush()
    expect(textOf(file)).toBe(`{"version":1,"sites":{"${SITE}":{"from":"https","crossCheck":true,"confirmedGrants":["https fs:[]"],"mode":{"a":1.0}},"https://other.eth":{"from":"swarm-node"}},"future":{"n":1.0},"also":2}`)
    store.forgetConfirmedGrants(SITE)
    await store.flush()
    expect(textOf(file)).toBe(`{"version":1,"sites":{"${SITE}":{"from":"https","crossCheck":true,"mode":{"a":1.0}},"https://other.eth":{"from":"swarm-node"}},"future":{"n":1.0},"also":2}`)
  })

  describe('when the person chooses for a site', () => {
    it('has the latest choice win over the members of the entry that this build cannot read, whichever way the choice is made', async () => {
      const file = tempFile(`{"version":1,"sites":{"${SITE}":{"from":"https","fromV2":{"kind":"node"},"mode":3},"https://b.eth":{"crossCheck":true,"modeV2":[1.0]},"https://c.eth":{"from":"https","extra":1}}}`)
      const store = open(file)
      store.setFrom(SITE, 'swarm-node')
      store.setCrossCheck('https://b.eth', false)
      store.setFrom('https://c.eth', 'https')
      await store.flush()
      expect(JSON.parse(textOf(file))).toEqual({ version: 1, sites: { [SITE]: { from: 'swarm-node' }, 'https://c.eth': { from: 'https' } } })
    })

    it('leaves what it cannot read of the confirmations when the person chooses a source', async () => {
      const file = tempFile(`{"version":1,"sites":{"${SITE}":{"from":"https","fromV2":1,"confirmedGrants":["https a","<new> b"]},"https://b.eth":{"from":"https","confirmedGrants":"secrets"}}}`)
      const store = open(file)
      store.setFrom(SITE, 'swarm-node')
      store.setFrom('https://b.eth', 'swarm-node')
      await store.flush()
      expect(textOf(file)).toBe(`{"version":1,"sites":{"${SITE}":{"from":"swarm-node","confirmedGrants":["https a","<new> b"]},"https://b.eth":{"from":"swarm-node","confirmedGrants":"secrets"}}}`)
    })

    it('counts a cross-check it cannot read as on, with the source it can read, and keeps it on when the source is chosen anew', async () => {
      const file = tempFile(`{"version":1,"sites":{"${SITE}":{"from":"https","crossCheck":"strict"},"https://b.eth":{"crossCheck":{"mode":"strict"}}}}`)
      const store = open(file)
      expect(store.get(SITE)).toEqual({ from: 'https', crossCheck: true })
      expect(hostFieldsOf(store.get(SITE))).toEqual({ loadFrom: 'https', crossCheck: true })
      expect(store.get('https://b.eth')).toEqual({ crossCheck: true })
      store.setFrom(SITE, 'swarm-node')
      await store.flush()
      expect(JSON.parse(textOf(file)).sites[SITE]).toEqual({ from: 'swarm-node', crossCheck: true })
      expect(open(file).get(SITE)).toEqual({ from: 'swarm-node', crossCheck: true })
    })

    it('turns a cross-check it cannot read off when the person turns it off, and not before', async () => {
      const file = tempFile(`{"version":1,"sites":{"${SITE}":{"from":"https","crossCheck":"strict"}}}`)
      const store = open(file)
      expect(store.setCrossCheck(SITE, false)).toBe(true)
      expect(store.get(SITE)).toEqual({ from: 'https', crossCheck: false })
      await store.flush()
      expect(JSON.parse(textOf(file)).sites[SITE]).toEqual({ from: 'https' })
    })
  })

  describe('when the person forgets what it belongs to', () => {
    const entries = `"https://a.eth":{"from":{"kind":"node"}},"https://b.eth":{"from":{"kind":"node"},"crossCheck":true},"https://c.eth":{"from":"https","confirmedGrants":["https k","<new> k2"],"fromV2":1}`

    it('takes out what it cannot read of the source and the cross-check with them, for one site as for every site', async () => {
      const file = tempFile(`{"version":1,"sites":{${entries}}}`)
      const store = open(file)
      store.forget('https://a.eth')
      store.forget('https://b.eth')
      store.forget('https://c.eth')
      await store.flush()
      expect(textOf(file)).toBe('{"version":1,"sites":{"https://c.eth":{"confirmedGrants":["https k","<new> k2"]}}}')
      expect(open(file).get('https://c.eth')).toEqual({ crossCheck: false })
    })

    it('takes out every entry, the confirmations it cannot read included, when everything is forgotten', async () => {
      const file = tempFile(`{"version":1,"later":{"n":1.0},"sites":{${entries},"not an origin":{"from":"https"}}}`)
      const store = open(file)
      store.forgetAll()
      await store.flush()
      expect(textOf(file)).toBe('{"version":1,"sites":{"not an origin":{"from":"https"}},"later":{"n":1.0}}')
    })

    it('tells the listeners that a site was forgotten, also when only what it cannot read of it was', async () => {
      const store = open(tempFile(`{"version":1,"sites":{${entries}}}`))
      const told: Array<string | null> = []
      store.onChange((origin) => { told.push(origin) })
      store.forget('https://a.eth')
      store.forget('https://never.eth')
      store.forgetAll()
      await store.flush()
      expect(told).toEqual(['https://a.eth', null])
    })

    it('takes out the confirmations of a site, the ones it cannot read included, and no choice', async () => {
      const file = tempFile(`{"version":1,"sites":{${entries},"https://d.eth":{"from":"https","confirmedGrants":"secrets"}}}`)
      const store = open(file)
      store.forgetConfirmedGrants('https://c.eth')
      store.forgetConfirmedGrants('https://d.eth')
      await store.flush()
      expect(JSON.parse(textOf(file)).sites['https://c.eth']).toEqual({ from: 'https', fromV2: 1 })
      expect(JSON.parse(textOf(file)).sites['https://d.eth']).toEqual({ from: 'https' })
    })

    it('takes out a site past the room the file has with the site, and every such site with everything, and leaves the members that name no site', async () => {
      const sites = Array.from({ length: MAX_CHOICE_ORIGINS + 2 }, (_, index) => `"https://s${String(index)}.eth":{"from":"https"}`)
      const file = tempFile(`{"version":1,"sites":{"not an origin":{"from":"https"},"https://list.eth":[ ],${sites.join(',')}}}`)
      const store = open(file)
      store.forget('https://s0.eth')
      store.forget('https://list.eth')
      await store.flush()
      expect(textOf(file)).not.toContain('"https://s0.eth"')
      expect(textOf(file)).not.toContain('"https://list.eth"')
      expect(textOf(file)).toContain('"https://s1.eth":{"from":"https"}')
      store.forgetAll()
      await store.flush()
      expect(textOf(file)).toBe('{"version":1,"sites":{"not an origin":{"from":"https"}}}')
      expect(open(file).get('https://s1.eth')).toEqual({ crossCheck: false })
    })
  })

  describe('a confirmation it cannot read', () => {
    it('stays in the list of the site when another is added, and the entry that holds only such confirmations is not erased by it', async () => {
      const file = tempFile(`{"version":1,"sites":{"${SITE}":{"confirmedGrants":["https a","<new> b"]},"https://b.eth":{"confirmedGrants":["<new> only"]}}}`)
      const store = open(file)
      expect(store.confirmedGrants(SITE, 'https')).toEqual(['a'])
      store.confirmGrants(SITE, ['c'], 'https')
      store.confirmGrants('https://b.eth', ['d'], 'https')
      await store.flush()
      expect(textOf(file)).toBe(`{"version":1,"sites":{"${SITE}":{"confirmedGrants":["https a","https c","<new> b"]},"https://b.eth":{"confirmedGrants":["https d","<new> only"]}}}`)
    })

    it('stays when the confirmations of a grant the site no longer holds are forgotten, which it cannot tell', async () => {
      const file = tempFile(`{"version":1,"sites":{"${SITE}":{"confirmedGrants":["https a","<new> b"]}}}`)
      const store = open(file)
      store.retainConfirmedGrants(SITE, [])
      await store.flush()
      expect(textOf(file)).toBe(`{"version":1,"sites":{"${SITE}":{"confirmedGrants":["<new> b"]}}}`)
    })

    it('is in no confirmation the store gives, and is counted among what the entry holds that it cannot read', () => {
      const file = tempFile(`{"version":1,"sites":{"${SITE}":{"confirmedGrants":["<new> b"]}}}`)
      const lines: string[] = []
      const store = new LoadChoicesStore(file, undefined, (line) => { lines.push(line) })
      expect(store.confirmedGrants(SITE, 'https')).toEqual([])
      expect(lines).toEqual([expect.stringMatching(/^\[load-choices\] 1 site load choices hold something this build cannot read/)])
    })
  })

  describe('an entry for a site that this build cannot read as an entry', () => {
    it('is not written over by a choice, a cross-check or a confirmation for the site, which are refused', async () => {
      const file = tempFile(`{"version":1,"sites":{"https://num.eth":5,"${SITE}":{"from":"https"}}}`)
      const before = textOf(file)
      const store = open(file)
      expect(store.setFrom('https://num.eth', 'https')).toBe(false)
      expect(store.setCrossCheck('https://num.eth', true)).toBe(false)
      store.confirmGrants('https://num.eth', ['k'], 'https')
      expect(store.confirmedGrants('https://num.eth', 'https')).toEqual([])
      store.setFrom(SITE, 'swarm-node')
      await store.flush()
      expect(textOf(file)).toBe(before.replace('"from":"https"', '"from":"swarm-node"'))
    })
  })

  it('keeps an entry that holds only members it cannot read, which count as a cross-check turned on when that is the member, and the answer the person gives later replaces them', async () => {
    const file = tempFile(`{"version":1,"sites":{"${SITE}":{"from": {"kind":"node"},"crossCheck":"yes","mode":3}}}`)
    const store = open(file)
    expect(store.get(SITE)).toEqual({ crossCheck: true })
    store.setCrossCheck(SITE, true)
    await store.flush()
    expect(JSON.parse(textOf(file))).toEqual({ version: 1, sites: { [SITE]: { crossCheck: true } } })
  })

  it('is not read as a choice when its confirmations are no list, the member stays, and no confirmation is written beside it', async () => {
    const file = tempFile(`{"version":1,"sites":{"${SITE}":{"from":"https","confirmedGrants":"secrets:[]"}}}`)
    const store = open(file)
    expect(store.confirmedGrants(SITE, 'https')).toEqual([])
    store.setFrom(SITE, 'swarm-node')
    await store.flush()
    expect(JSON.parse(textOf(file))).toEqual({ version: 1, sites: { [SITE]: { from: 'swarm-node', confirmedGrants: 'secrets:[]' } } })
    store.confirmGrants(SITE, ['fs:[]'], 'https')
    await store.flush()
    expect(JSON.parse(textOf(file))).toEqual({ version: 1, sites: { [SITE]: { from: 'swarm-node', confirmedGrants: 'secrets:[]' } } })
    expect(store.confirmedGrants(SITE, 'https')).toEqual([])
  })

  it('has the members it cannot read replaced by the choice made for the same site', async () => {
    const file = tempFile(`{"version":1,"sites":{"https://future.eth":${FUTURE}}}`)
    const store = open(file)
    store.setFrom('https://future.eth', 'https')
    await store.flush()
    expect(JSON.parse(textOf(file))).toEqual({ version: 1, sites: { 'https://future.eth': { from: 'https' } } })
  })

  it('is said once in the log under the name of the store, and to a report as a count in fixed words', () => {
    const file = tempFile(`{"version":1,"sites":{"https://future.eth":${FUTURE},"https://num.eth":5,"${SITE}":{"from":"https","mode":1}}}`)
    const lines: string[] = []
    new LoadChoicesStore(file, undefined, (line) => { lines.push(line) }).get(SITE)
    expect(lines).toEqual([expect.stringMatching(/^\[load-choices\] 3 site load choices hold something this build cannot read/)])
    expect(noted).toEqual([{ area: 'load-choices', summary: 'The site load choices: 3 entries are kept as the file has them, because this build cannot read them.', code: 'kept-records', detail: 'load-choices.json' }])
  })

  describe('in a file that cannot be used as a whole', () => {
    it('is copied beside itself when it is not JSON, read as empty and written over once the copy is read back, and the store says so under its own name and to a report', async () => {
      const text = '{ not json'
      const file = tempFile(text)
      const lines: string[] = []
      const store = new LoadChoicesStore(file, undefined, (line) => { lines.push(line) })
      expect(store.get(SITE)).toEqual({ crossCheck: false })
      expect(store.setFrom(SITE, 'https')).toBe(true)
      await store.flush()
      expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe(text)
      expect(JSON.parse(textOf(file))).toEqual({ version: 1, sites: { [SITE]: { from: 'https' } } })
      expect(lines).toEqual([expect.stringMatching(/^\[load-choices\] .*a copy is kept beside it$/)])
      expect(noted).toEqual([expect.objectContaining({ area: 'load-choices', code: 'set-aside', detail: 'load-choices.json' })])
    })

    it.each([
      ['is of another version', `{"version":2,"sites":{"${SITE}":{"from":"https","crossCheck":true}}}`],
      ['holds no object of sites', '{"version":1,"sites":[]}'],
      ['holds only its version', '{"version":1}']
    ])('is copied beside itself and left as it is when it %s: a choice is refused and told, nothing is written over it, and the store says so under its own name and to a report', async (_what, text) => {
      const file = tempFile(text)
      const lines: string[] = []
      const store = new LoadChoicesStore(file, undefined, (line) => { lines.push(line) })
      expect(store.get(SITE)).toEqual({ crossCheck: true })
      expect(store.setFrom(SITE, 'https')).toBe(false)
      expect(store.setCrossCheck(SITE, true)).toBe(false)
      expect(store.refusalOf(SITE)).toContain('cannot be changed safely')
      store.confirmGrants(SITE, ['k'], 'https')
      expect(() => { store.forget(SITE) }).toThrow('written down')
      expect(() => { store.forgetConfirmedGrants(SITE) }).toThrow('written down')
      expect(() => { store.forgetAll() }).toThrow('written down')
      await store.flush()
      expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe(text)
      expect(textOf(file)).toBe(text)
      expect(lines[0]).toMatch(/^\[load-choices\] .*a copy is kept beside it$/)
      expect(noted).toEqual([expect.objectContaining({ area: 'load-choices', code: 'blocked', detail: 'load-choices.json' })])
      expect(noted[0]?.summary).toContain('left as it is')
    })

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is left as it is when it cannot be read, which a restart may mend, and a choice is refused', async () => {
      const text = `{"version":1,"sites":{"${SITE}":{"from":"https","crossCheck":true}}}`
      const file = tempFile(text)
      chmodSync(file, 0o000)
      try {
        const store = new LoadChoicesStore(file, undefined, () => {})
        expect(store.get(SITE)).toEqual({ crossCheck: true })
        expect(store.setFrom(SITE, 'swarm-node')).toBe(false)
        expect(() => { store.forgetAll() }).toThrow('written down')
        await store.flush()
        expect(noted[0]).toEqual(expect.objectContaining({ area: 'load-choices', code: 'blocked' }))
        expect(noted[0]?.summary).toContain('could not be read, which a restart may mend')
      } finally {
        chmodSync(file, 0o600)
      }
      expect(textOf(file)).toBe(text)
      expect(new LoadChoicesStore(file, undefined, () => {}).get(SITE)).toEqual({ crossCheck: true }) // a file found unreadable stays blocked for the run
    })

    it('is not written over when no copy could be made, and no choice is taken for this run only', async () => {
      const text = '{ not json'
      const file = tempFile(text)
      for (let n = 0; n < 64; n += 1) writeFileSync(`${file}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
      const lines: string[] = []
      const store = new LoadChoicesStore(file, undefined, (line) => { lines.push(line) })
      expect(store.setFrom(SITE, 'https')).toBe(false)
      expect(store.setCrossCheck(SITE, true)).toBe(false)
      store.confirmGrants(SITE, ['k'], 'https')
      expect(() => { store.forgetAll() }).toThrow('written down')
      await store.flush()
      expect(textOf(file)).toBe(text)
      expect(store.get(SITE)).toEqual({ crossCheck: true })
      expect(store.confirmedGrants(SITE, 'https')).toEqual([])
      expect(lines.join('\n')).toContain('no copy could be kept')
      expect(lines.every((line) => line.startsWith('[load-choices]'))).toBe(true)
      expect(noted).toEqual([expect.objectContaining({ area: 'load-choices', code: 'blocked' })])
    })

    it('is not copied when the file is missing, and the first choice writes it', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'orivon-no-such-'))
      dirs.push(dir)
      const file = join(dir, 'verifier', 'load-choices.json')
      const store = open(file)
      expect(store.get(SITE)).toEqual({ crossCheck: false })
      expect(existsSync(file)).toBe(false)
      expect(store.setFrom(SITE, 'https')).toBe(true)
      await store.flush()
      expect(existsSync(`${file}.corrupt`)).toBe(false)
      expect(JSON.parse(textOf(file))).toEqual({ version: 1, sites: { [SITE]: { from: 'https' } } })
      expect(noted).toEqual([])
    })
  })
})
