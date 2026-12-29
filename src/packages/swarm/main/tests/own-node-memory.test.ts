import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OWN_NODE_FILE } from '../../integration/declaration.js'
import { reportOfView } from '../../integration/own-node-wire.js'
import { NO_REMEMBERED_NODE, OWN_NODE_MEMORY_FILE, fileOwnNodeMemory, memoryOwnNodeMemory } from '../own-node-memory.js'
import { createOwnNodeRelay } from '../own-node-relay.js'
import { ownNodePlace, setOwnNodePlace } from '../../../../main/sessions/own-node-place.js'
import { targetOf } from '../../publisher/target.js'
import { NODE_WORDS } from '../../publisher/own-node/words.js'
import type { OwnNodePlace } from '../../../../main/sessions/own-node-place.js'
import type { OwnNodeView } from '../../publisher/own-node/view.js'

const TOKEN = 'tok-9f2c7a1e5b3d'
const LOCAL: OwnNodeView = { chosen: 'own', named: true, url: 'http://127.0.0.1:1733', shown: 'http://127.0.0.1:1733', road: 'local', tokenKept: true, tokenLasts: true, checking: false, words: 'Your node answered as a Swarm node.' }
const NOTHING: OwnNodeView = { chosen: 'builtin', named: false, url: undefined, shown: undefined, road: undefined, tokenKept: false, tokenLasts: false, checking: false, words: 'No node is named.' }

const folders: string[] = []
afterEach(() => {
  setOwnNodePlace(undefined)
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
const profile = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-memory-'))
  folders.push(folder)
  return folder
}

describe('what the browser remembers of the node the person named, between runs', () => {
  it('keeps where the node listens and whether it was chosen, as a host, a port and a word, and never a token', () => {
    const folder = profile()
    const first = fileOwnNodeMemory(folder)
    expect(first.read()).toEqual(NO_REMEMBERED_NODE)
    first.write({ chosen: 'own', place: { host: '127.0.0.1', port: 1733 } })
    const text = readFileSync(join(folder, OWN_NODE_MEMORY_FILE), 'utf8')
    expect(JSON.parse(text)).toEqual({ version: 1, chosen: 'own', host: '127.0.0.1', port: 1733 })
    expect(text).not.toMatch(/token|tok-/i)
    // A new run reads it back.
    expect(fileOwnNodeMemory(folder).read()).toEqual({ chosen: 'own', place: { host: '127.0.0.1', port: 1733 } })
  })

  it('reads a missing, unreadable, foreign or damaged file as no node, and a place that is no place as none', () => {
    const folder = profile()
    expect(fileOwnNodeMemory(folder).read()).toEqual(NO_REMEMBERED_NODE)
    const path = join(folder, OWN_NODE_MEMORY_FILE)
    for (const text of ['not json', '{"version":2,"chosen":"own","host":"127.0.0.1","port":1}', 'null', '[]']) {
      writeFileSync(path, text)
      expect(fileOwnNodeMemory(folder).read()).toEqual(NO_REMEMBERED_NODE)
    }
    for (const port of [0, 65536, 1.5, '1733', null]) {
      writeFileSync(path, JSON.stringify({ version: 1, chosen: 'own', host: '127.0.0.1', port }))
      expect(fileOwnNodeMemory(folder).read()).toEqual({ chosen: 'own', place: undefined })
    }
    writeFileSync(path, JSON.stringify({ version: 1, chosen: 'something', host: '', port: 1733 }))
    expect(fileOwnNodeMemory(folder).read()).toEqual(NO_REMEMBERED_NODE)
  })

  it('reads the setting file an earlier version kept until its own file exists, so the first run after the update is covered, and never reads it over its own', () => {
    const folder = profile()
    expect(fileOwnNodeMemory(folder).read()).toEqual(NO_REMEMBERED_NODE)
    writeFileSync(join(folder, OWN_NODE_FILE), JSON.stringify({ version: 1, chosen: 'own', url: 'http://127.0.0.1:1733' }))
    expect(fileOwnNodeMemory(folder).read()).toEqual({ chosen: 'own', place: { host: '127.0.0.1', port: 1733 } })
    // A node on the internet has no place on this computer, and a setting that is no setting is no node.
    writeFileSync(join(folder, OWN_NODE_FILE), JSON.stringify({ version: 1, chosen: 'own', url: 'https://bee.example.org' }))
    expect(fileOwnNodeMemory(folder).read()).toEqual({ chosen: 'own', place: undefined })
    for (const text of ['not json', JSON.stringify({ version: 2, chosen: 'own', url: 'http://127.0.0.1:1733' }), JSON.stringify({ version: 1, chosen: 'own' })]) {
      writeFileSync(join(folder, OWN_NODE_FILE), text)
      expect(fileOwnNodeMemory(folder).read()).toEqual(NO_REMEMBERED_NODE)
    }
    // Its own file, once there, is the word, even when it says there is no node.
    writeFileSync(join(folder, OWN_NODE_FILE), JSON.stringify({ version: 1, chosen: 'own', url: 'http://127.0.0.1:1733' }))
    fileOwnNodeMemory(folder).write(NO_REMEMBERED_NODE)
    expect(fileOwnNodeMemory(folder).read()).toEqual(NO_REMEMBERED_NODE)
  })

  it('says it could not write the file, and goes on with what it holds for this run', () => {
    const folder = profile()
    writeFileSync(join(folder, 'in-the-way'), 'a file where a folder is needed')
    const said: string[] = []
    const memory = fileOwnNodeMemory(join(folder, 'in-the-way'), (line) => { said.push(line) })
    memory.write({ chosen: 'own', place: { host: '127.0.0.1', port: 1733 } })
    expect(said).toHaveLength(1)
    expect(said[0]).not.toMatch(/127\.0\.0\.1|1733/)
    expect(memory.read()).toEqual({ chosen: 'own', place: { host: '127.0.0.1', port: 1733 } })
  })

  it('keeps nothing for a private session: a run with no file', () => {
    const memory = memoryOwnNodeMemory()
    memory.write({ chosen: 'own', place: { host: '127.0.0.1', port: 1733 } })
    expect(memory.read()).toEqual({ chosen: 'own', place: { host: '127.0.0.1', port: 1733 } })
    expect(memoryOwnNodeMemory().read()).toEqual(NO_REMEMBERED_NODE)
  })
})

describe('a restart, before the node\'s page has reported', () => {
  it('arms the gate that keeps pages away from the node at once, from the place the last run reported', () => {
    const folder = profile()
    // The last run: the page reported the node on this computer, chosen.
    const lastRun = createOwnNodeRelay(10, () => {})
    lastRun.remember(fileOwnNodeMemory(folder))
    lastRun.take(reportOfView(LOCAL))
    // This run: nothing has reported, and the gate is already told.
    const places: Array<OwnNodePlace | undefined> = []
    const relay = createOwnNodeRelay(10, (place) => { places.push(place); setOwnNodePlace(place) })
    expect(ownNodePlace()).toBeUndefined()
    relay.remember(fileOwnNodeMemory(folder))
    expect(relay.view()).toBeUndefined()
    expect(places).toEqual([{ host: '127.0.0.1', port: 1733 }])
    expect(ownNodePlace()).toEqual({ host: '127.0.0.1', port: 1733 })
  })

  it('never reads the person\'s choice as the browser\'s node: the older codes\' feeds are refused in words, not sent to the browser\'s node', async () => {
    const folder = profile()
    const lastRun = createOwnNodeRelay(10, () => {})
    lastRun.remember(fileOwnNodeMemory(folder))
    lastRun.take(reportOfView(LOCAL))
    const relay = createOwnNodeRelay(10, () => {})
    expect(relay.chosen()).toBe('builtin')
    relay.remember(fileOwnNodeMemory(folder))
    expect(relay.chosen()).toBe('own')
    const builtin = { stamps: async () => ({ ok: true as const, stamps: [] }) } as never
    const target = targetOf({ node: builtin, nodeReady: async () => undefined, chosen: () => relay.chosen(), own: () => undefined })
    expect(target.kind).toBe('own')
    expect(target.node).not.toBe(builtin)
    expect(await target.ready()).toBe(NODE_WORDS.browserNodeOnly)
  })

  it('replaces what it remembered with what the page reports, and keeps the new word for the next run', () => {
    const folder = profile()
    const memory = fileOwnNodeMemory(folder)
    memory.write({ chosen: 'own', place: { host: '127.0.0.1', port: 1733 } })
    const places: Array<OwnNodePlace | undefined> = []
    const relay = createOwnNodeRelay(10, (place) => { places.push(place) })
    relay.remember(memory)
    // The page's storage was cleared: it reports no node, and the gate and the choice follow.
    relay.take(reportOfView(NOTHING))
    expect(places).toEqual([{ host: '127.0.0.1', port: 1733 }, undefined])
    expect(relay.chosen()).toBe('builtin')
    expect(fileOwnNodeMemory(folder).read()).toEqual(NO_REMEMBERED_NODE)
    // A node on the internet is no place on this computer.
    relay.take(reportOfView({ ...LOCAL, url: 'https://bee.example.org', shown: 'https://bee.example.org', road: 'route' }))
    expect(fileOwnNodeMemory(folder).read()).toEqual({ chosen: 'own', place: undefined })
  })

  it('writes the file only when the word changed, and never puts a token in it', () => {
    const folder = profile()
    const relay = createOwnNodeRelay(10, () => {})
    relay.remember(fileOwnNodeMemory(folder))
    relay.take(reportOfView(LOCAL))
    const path = join(folder, OWN_NODE_MEMORY_FILE)
    expect(existsSync(path)).toBe(true)
    writeFileSync(path, 'changed by hand')
    relay.take(reportOfView({ ...LOCAL, words: 'Another sentence.' }))
    expect(readFileSync(path, 'utf8')).toBe('changed by hand')
    expect(readFileSync(path, 'utf8')).not.toContain(TOKEN)
  })
})
