import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT } from '../../../tests/privilege-scan.js'
import { OG_PACKET } from '../index.js'
import { packet } from '../../packet.js'
import { OG_DECLARATION, OG_DECLARATION_ID, OG_ENTRY, OG_ICON, OG_NAMESPACE, OG_PACKAGE, OG_SCRIPT_PATH } from '../../integration/declaration.js'
import { OG_LIMO_DECLARATION, OG_LIMO_DECLARATION_ID, OG_LIMO_ENTRY, OG_LIMO_SCRIPT_PATH } from '../../limo/declaration.js'

const paths = [...Object.keys(packet.pages).map((path) => path.slice(1)), 'host.js', OG_LIMO_SCRIPT_PATH.slice(1)]
const manifest = JSON.parse(packet.manifest(paths)) as { id: string, version: string, entry: string, assets: string[], capabilities: unknown, integrations: Array<{ id: string, type: string, hosting: string, namespaces: string[], codes: string[], uses: Array<{ code: string }> }> }

describe('the .og packet', () => {
  it('is the package orivon.og, listed under the name its folder has, and declares every id its listing names', () => {
    expect(OG_PACKET.name).toBe('og')
    expect(manifest.id).toBe(OG_PACKAGE)
    expect(manifest.integrations.map((each) => each.id)).toEqual([...OG_PACKET.ids])
    // The order is the order of the rows: the proven resolver is asked first.
    expect(OG_PACKET.ids).toEqual([OG_DECLARATION_ID, OG_LIMO_DECLARATION_ID])
    // A profile that already holds the first is given the second, which the version's move alone would not add.
    expect(OG_PACKET.later).toEqual([OG_LIMO_DECLARATION_ID])
    expect(OG_PACKET.optional).toEqual([OG_LIMO_DECLARATION_ID])
    expect(manifest.version).toBe('1.2.0')
    expect(OG_PACKET.address).toBe('og.orivon.eth')
    expect(OG_PACKET.publisher).toMatchObject({ kind: 'owner' })
  })

  it('declares a name resolver of .og that answers NAMES_0_1 and asks for no more than the Ethereum read code', () => {
    const [declared] = manifest.integrations
    expect(declared).toMatchObject({ type: 'name-resolution', hosting: 'worker', namespaces: [OG_NAMESPACE], codes: ['NAMES_0_1'] })
    expect(declared?.uses.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY'])
    expect(declared).toEqual(JSON.parse(JSON.stringify(OG_DECLARATION)))
    expect(manifest.capabilities).toEqual({})
  })

  it('declares a second resolver of .og, a page that reaches og.limo and no other server, and leaves the first one without any capability', () => {
    const [first, second] = manifest.integrations
    expect(manifest.integrations).toHaveLength(2)
    expect(first).not.toHaveProperty('capabilities')
    expect(second).toEqual(JSON.parse(JSON.stringify(OG_LIMO_DECLARATION)))
    expect(second).toMatchObject({ type: 'name-resolution', hosting: 'page', namespaces: [OG_NAMESPACE], codes: ['NAMES_0_1'], capabilities: { net: { https: { connect: ['og.limo:443'] } } } })
    expect(second?.uses.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY'])
  })

  it('holds its icon, the second resolver\'s page and the two scripts, each from a source that exists; the entry is the first one\'s script', () => {
    expect(Object.keys(packet.pages).sort()).toEqual([`/${OG_ICON}`, `/${OG_LIMO_ENTRY}`].sort())
    expect(Object.keys(packet.scripts).sort()).toEqual([OG_SCRIPT_PATH, OG_LIMO_SCRIPT_PATH].sort())
    expect(existsSync(join(ROOT, packet.scripts[OG_LIMO_SCRIPT_PATH] as string))).toBe(true)
    expect(OG_DECLARATION.entry).toBe(OG_SCRIPT_PATH.slice(1))
    expect(manifest.entry).toBe(OG_ENTRY)
    expect(manifest.assets).toEqual([OG_ICON, OG_LIMO_ENTRY, OG_LIMO_SCRIPT_PATH.slice(1)])
    expect(existsSync(join(ROOT, packet.scripts[OG_SCRIPT_PATH] as string))).toBe(true)
  })
})
