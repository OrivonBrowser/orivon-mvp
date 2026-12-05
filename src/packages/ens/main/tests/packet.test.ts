import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT } from '../../../tests/privilege-scan.js'
import { ENS_PACKET } from '../index.js'
import { packet } from '../../packet.js'
import { ENS_DECLARATION, ENS_DECLARATION_ID, ENS_ENTRY, ENS_ICON, ENS_NAMESPACE, ENS_PACKAGE, ENS_SCRIPT_PATH } from '../../integration/declaration.js'

const paths = [...Object.keys(packet.pages).map((path) => path.slice(1)), 'host.js']
const manifest = JSON.parse(packet.manifest(paths)) as { id: string, entry: string, assets: string[], capabilities: unknown, integrations: Array<{ id: string, type: string, hosting: string, namespaces: string[], codes: string[], uses: Array<{ code: string }> }> }

describe('the .eth packet', () => {
  it('is the package orivon.ens, listed under the name its folder has, and declares every id its listing names', () => {
    expect(ENS_PACKET.name).toBe('ens')
    expect(manifest.id).toBe(ENS_PACKAGE)
    expect(manifest.integrations.map((each) => each.id)).toEqual([...ENS_PACKET.ids])
    expect(ENS_PACKET.ids).toEqual([ENS_DECLARATION_ID])
    expect(ENS_PACKET.address).toBe('ens.orivon.eth')
    expect(ENS_PACKET.publisher).toMatchObject({ kind: 'owner' })
  })

  it('declares a name resolver of .eth that answers the four name codes and asks for no more than the Ethereum read code', () => {
    const [declared] = manifest.integrations
    expect(declared).toMatchObject({ type: 'name-resolution', hosting: 'page', namespaces: [ENS_NAMESPACE], codes: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'] })
    expect(declared?.uses.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY', 'ETH_0_1', 'ETH_NET_0_1'])
    expect(declared).toEqual(JSON.parse(JSON.stringify(ENS_DECLARATION)))
    expect(manifest.capabilities).toEqual({})
  })

  it('holds the entry page, its icon and the one script it loads, from a source that exists', () => {
    expect(Object.keys(packet.pages).sort()).toEqual([`/${ENS_ENTRY}`, `/${ENS_ICON}`].sort())
    expect(packet.pages[`/${ENS_ENTRY}`]).toContain(`src="${ENS_SCRIPT_PATH}"`)
    expect(manifest.entry).toBe(ENS_ENTRY)
    expect(manifest.assets).toEqual([ENS_ICON, 'host.js'].sort((a, b) => paths.indexOf(a) - paths.indexOf(b)))
    expect(existsSync(join(ROOT, packet.scripts[ENS_SCRIPT_PATH] as string))).toBe(true)
  })
})
