// A network node that runs on this computer and the rows of "Load sites from" that read through it, over fixture declarations: a row reads through a node when its reader uses a code the
// node answers or is the node's own site's and reaches a program on this computer, never when it reads the network alone; the node's switch moves those rows, or its own row with none.
import { describe, expect, it } from 'vitest'
import type { NetworkNodeIntegration, ProtocolIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import type { RevocationOf } from '../../../integrations/claimed-schemes.js'
import { isLocalNode, localNodes, nodeSwitchIsOn, rowsReadingThrough, useNode } from '../node-readers.js'
import { installed, seeded } from './support.js'

const SITE = 'https://nodes.example'
const OTHER = 'https://other.example'
const PORT = '24990'
const CODE = 'FIXNODE_0_1'

const NODE: NetworkNodeIntegration = { type: 'network-node', id: 'node', name: 'Fixture node', hosting: 'page', entry: 'node.html', codes: [CODE, 'FIXNODE_0_2'], local: true, background: true, capabilities: { net: { tcp: { listen: { local: [PORT] } } } } }
const reader = (id: string, over: Partial<ProtocolIntegration> = {}): ProtocolIntegration => ({
  type: 'protocol',
  id,
  name: `Reader ${id}`,
  hosting: 'page',
  entry: 'reader.html',
  schemes: ['fixture'],
  loadRows: [
    { id: 'node', record: 'fixture', mode: 'on', source: 'Fixture node', note: 'verified' },
    { id: 'net', record: 'fixture', mode: 'ask', source: 'Servers', note: 'verified', networkOnly: true }
  ],
  ...over
})
/** The reader of the node's own site: it connects to the node's loopback port. */
const OWN = reader('own', { capabilities: { net: { tcp: { connect: [`localhost:${PORT}`] } } } })
/** A reader of another site that asks for the node's code, and one that asks for nothing and reaches nothing. */
const ASKS = reader('asks', { uses: [{ code: CODE, why: 'Reads through the node.' }] })
const PLAIN = reader('plain')

const rowId = (origin: string, declaration: string, row: string): string => loadRowEntryId(origin, declaration, 'fixture', row)
const noRevocation = (): undefined => undefined

function world (...readers: Array<readonly [string, ProtocolIntegration]>): readonly IntegrationEntry[] {
  return seeded(
    installed(NODE, CODE, SITE),
    installed(NODE, 'FIXNODE_0_2', SITE),
    ...readers.flatMap(([origin, declaration]) => [
      installed(declaration, 'fixture', origin),
      installed(declaration, 'fixture', origin, { row: { record: 'fixture', id: 'node' } }),
      installed(declaration, 'fixture', origin, { row: { record: 'fixture', id: 'net' } })
    ])
  )
}
const stateOf = (entries: readonly IntegrationEntry[], id: string): string | undefined => entries.find((entry) => entry.id === id)?.state
/** The state of each of the node's own rows, by the code it answers. */
const ownStates = (entries: readonly IntegrationEntry[]): Record<string, string> => Object.fromEntries(entries.filter((entry) => entry.id === `${SITE}#node`).map((entry) => [entry.key, entry.state]))
const nodeOf = (entries: readonly IntegrationEntry[]): IntegrationEntry => localNodes(entries)[0] as IntegrationEntry
const used = (entries: readonly IntegrationEntry[], on: boolean): readonly IntegrationEntry[] => {
  const edit = useNode(`${SITE}#node`, on, noRevocation)(entries)
  if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
  return edit.entries
}

describe('the local nodes of the registry', () => {
  it('are the installed network nodes that say they run on this computer, one for each declaration however many codes it answers', () => {
    const other: NetworkNodeIntegration = { type: 'network-node', id: 'remote', name: 'Remote node', hosting: 'page', entry: 'node.html', codes: ['FIXREMOTE_0_1'] }
    const entries = seeded(installed(NODE, CODE, SITE), installed(NODE, 'FIXNODE_0_2', SITE), installed(other, 'FIXREMOTE_0_1', OTHER))
    expect(localNodes(entries).map((entry) => entry.id)).toEqual([`${SITE}#node`])
    expect(entries.filter(isLocalNode)).toHaveLength(2)
  })
})

describe('the rows that read through a node', () => {
  it('are the rows of its own site\'s reader that reach this computer, and never the row that reads the network only', () => {
    const entries = world([SITE, OWN])
    expect(rowsReadingThrough(entries, noRevocation, nodeOf(entries))).toEqual([rowId(SITE, 'own', 'node')])
  })

  it('are the rows of a reader of another site that uses a code the node answers, and not those of a reader that asks for nothing', () => {
    const entries = world([OTHER, ASKS], ['https://third.example', PLAIN])
    expect(rowsReadingThrough(entries, noRevocation, nodeOf(entries))).toEqual([rowId(OTHER, 'asks', 'node')])
  })

  it('are none while the reader that brought them is off', () => {
    const entries = world([SITE, OWN])
    const off = used(entries, true).map((entry) => entry.id === `${SITE}#own` ? { ...entry, state: 'off' as const } : entry)
    expect(rowsReadingThrough(off, noRevocation, nodeOf(off))).toEqual([])
  })
})

describe('the switch of a node', () => {
  it('stands On while a row that reads through it is not Off, and Off when every such row is', () => {
    const entries = world([SITE, OWN])
    expect(nodeSwitchIsOn(entries, noRevocation, nodeOf(entries))).toBe(true)
    const off = used(entries, false)
    expect(nodeSwitchIsOn(off, noRevocation, nodeOf(off))).toBe(false)
  })

  it('reads the node\'s own row when no row reads through it', () => {
    const entries = world()
    expect(nodeSwitchIsOn(entries, noRevocation, nodeOf(entries))).toBe(true)
    const off = used(entries, false)
    expect(nodeSwitchIsOn(off, noRevocation, nodeOf(off))).toBe(false)
  })

  it('moves the rows that read through the node and no other: the row that reads the network only keeps its mode, and so does every other row', () => {
    const entries = world([SITE, OWN], [OTHER, PLAIN])
    const off = used(entries, false)
    expect(stateOf(off, rowId(SITE, 'own', 'node'))).toBe('off')
    expect(stateOf(off, rowId(SITE, 'own', 'net'))).toBe('ask')
    expect(stateOf(off, rowId(OTHER, 'plain', 'node'))).toBe('on')
    expect(stateOf(off, `${SITE}#node`)).toBe('on')
    const on = used(off, true)
    expect(stateOf(on, rowId(SITE, 'own', 'node'))).toBe('on')
    expect(stateOf(on, rowId(SITE, 'own', 'net'))).toBe('ask')
    expect(off.map((entry) => entry.id)).toEqual(entries.map((entry) => entry.id))
  })

  it('turns an Ask row On when the switch goes On, and a node no row reads through is switched by its own rows', () => {
    const entries = world([SITE, OWN])
    const ask = used(entries, false).map((entry) => entry.id === rowId(SITE, 'own', 'node') ? { ...entry, state: 'ask' as const } : entry)
    expect(stateOf(used(ask, true), rowId(SITE, 'own', 'node'))).toBe('on')
    const alone = world()
    const off = used(alone, false)
    expect(off.filter((entry) => entry.id === `${SITE}#node`).map((entry) => entry.state)).toEqual(['off', 'off'])
    expect(used(off, true).filter((entry) => entry.id === `${SITE}#node`).map((entry) => entry.state)).toEqual(['on', 'on'])
  })

  it('turns the node\'s own rows back on when the person turned them off while a row that reads through it stayed On, and moves nothing else', () => {
    const entries = world([SITE, OWN])
    const own = entries.map((entry) => entry.id === `${SITE}#node` ? { ...entry, state: 'off' as const } : entry)
    expect(nodeSwitchIsOn(own, noRevocation, nodeOf(own))).toBe(true)
    const on = used(own, true)
    expect(on.filter((entry) => entry.id === `${SITE}#node`).map((entry) => entry.state)).toEqual(['on', 'on'])
    expect(stateOf(on, rowId(SITE, 'own', 'node'))).toBe('on')
    expect(stateOf(on, rowId(SITE, 'own', 'net'))).toBe('ask')
    expect(on.map((entry) => entry.id)).toEqual(entries.map((entry) => entry.id))
  })

  it('leaves the node\'s own rows as they are when the switch goes Off while rows read through it, and an own row that is Ask or On when it goes On', () => {
    const entries = world([SITE, OWN])
    expect(used(entries, false).filter((entry) => entry.id === `${SITE}#node`).map((entry) => entry.state)).toEqual(['on', 'on'])
    const asking = entries.map((entry) => entry.id === `${SITE}#node` && entry.key === CODE ? { ...entry, state: 'ask' as const } : entry)
    expect(ownStates(used(asking, true))).toEqual({ [CODE]: 'ask', FIXNODE_0_2: 'on' })
  })

  it('never turns on an own row the revocation list names, with rows that read through the node or with none, and still turns the others on', () => {
    const revoked: RevocationOf = (entry) => entry.key === CODE && entry.id === `${SITE}#node` ? 'Turned off by Orivon' : undefined
    for (const readers of [[[SITE, OWN]] as const, []] as const) {
      const entries = world(...readers).map((entry) => entry.id === `${SITE}#node` ? { ...entry, state: 'off' as const } : entry)
      const edit = useNode(`${SITE}#node`, true, revoked)(entries)
      if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
      expect(ownStates(edit.entries)).toEqual({ [CODE]: 'off', FIXNODE_0_2: 'on' })
    }
  })

  it('refuses an id that is no local node', () => {
    const entries = world([SITE, OWN])
    expect(useNode(`${SITE}#own`, false, noRevocation)(entries)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(useNode('https://nowhere.example#node', false, noRevocation)(entries)).toEqual({ ok: false, reason: 'unknown-entry' })
  })
})
