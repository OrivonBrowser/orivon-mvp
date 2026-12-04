import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT } from '../../../tests/privilege-scan.js'
import { OG_PACKET } from '../index.js'
import { packet } from '../../packet.js'
import { OG_DECLARATION, OG_DECLARATION_ID, OG_ENTRY, OG_ICON, OG_NAMESPACE, OG_PACKAGE, OG_SCRIPT_PATH } from '../../integration/declaration.js'

const paths = [...Object.keys(packet.pages).map((path) => path.slice(1)), 'host.js']
const manifest = JSON.parse(packet.manifest(paths)) as { id: string, entry: string, assets: string[], capabilities: unknown, integrations: Array<{ id: string, type: string, hosting: string, namespaces: string[], codes: string[], uses: Array<{ code: string }> }> }

describe('the .og packet', () => {
  it('is the package orivon.og, listed under the name its folder has, and declares every id its listing names', () => {
    expect(OG_PACKET.name).toBe('og')
    expect(manifest.id).toBe(OG_PACKAGE)
    expect(manifest.integrations.map((each) => each.id)).toEqual([...OG_PACKET.ids])
    expect(OG_PACKET.ids).toEqual([OG_DECLARATION_ID])
    expect(OG_PACKET.address).toBe('og.orivon.eth')
    expect(OG_PACKET.publisher).toMatchObject({ kind: 'owner' })
  })

  it('declares a name resolver of .og that answers NAMES_0_1 and asks for no more than the Ethereum read code', () => {
    const [declared] = manifest.integrations
    expect(declared).toMatchObject({ type: 'name-resolution', hosting: 'page', namespaces: [OG_NAMESPACE], codes: ['NAMES_0_1'] })
    expect(declared?.uses.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY'])
    expect(declared).toEqual(JSON.parse(JSON.stringify(OG_DECLARATION)))
    expect(manifest.capabilities).toEqual({})
  })

  it('holds the entry page, its icon and the one script it loads, from a source that exists', () => {
    expect(Object.keys(packet.pages).sort()).toEqual([`/${OG_ENTRY}`, `/${OG_ICON}`].sort())
    expect(packet.pages[`/${OG_ENTRY}`]).toContain(`src="${OG_SCRIPT_PATH}"`)
    expect(manifest.entry).toBe(OG_ENTRY)
    expect(manifest.assets).toEqual([OG_ICON, 'host.js'].sort((a, b) => paths.indexOf(a) - paths.indexOf(b)))
    expect(existsSync(join(ROOT, packet.scripts[OG_SCRIPT_PATH] as string))).toBe(true)
  })
})
