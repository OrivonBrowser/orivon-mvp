import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseManifest } from '../../../../loader/manifest/manifest.js'
import { ROOT } from '../../../tests/privilege-scan.js'
import { UNSTOPPABLE_PACKET } from '../index.js'
import { packet } from '../../packet.js'
import { NAMES_CODE, UNSTOPPABLE_DECLARATION, UNSTOPPABLE_DECLARATION_ID, UNSTOPPABLE_ENTRY, UNSTOPPABLE_ICON, UNSTOPPABLE_PACKAGE, UNSTOPPABLE_SCRIPT_PATH } from '../../integration/declaration.js'
import { ENDINGS } from '../../integration/endings.js'

const paths = [...Object.keys(packet.pages).map((path) => path.slice(1)), UNSTOPPABLE_SCRIPT_PATH.slice(1)]
const text = packet.manifest(paths)
const manifest = JSON.parse(text) as { id: string, entry: string, assets: string[], capabilities: unknown, integrations: unknown[] }

describe('the Unstoppable Domains packet', () => {
  it('is the package orivon.unstoppable at unstoppable.orivon.eth, and declares the id its listing names', () => {
    expect(UNSTOPPABLE_PACKET).toMatchObject({ name: 'unstoppable', address: 'unstoppable.orivon.eth', ids: [UNSTOPPABLE_DECLARATION_ID], publisher: { kind: 'owner' } })
    expect(manifest.id).toBe(UNSTOPPABLE_PACKAGE)
    expect(manifest.integrations).toEqual([JSON.parse(JSON.stringify(UNSTOPPABLE_DECLARATION))])
  })

  it('declares a name resolver of every ending, which the loader reads whole', () => {
    expect(UNSTOPPABLE_DECLARATION).toMatchObject({ type: 'name-resolution', hosting: 'page', codes: [NAMES_CODE] })
    const read = parseManifest(JSON.parse(text))
    expect(read.ok && read.manifest.integrations?.[0]).toMatchObject({ namespaces: ENDINGS.map((ending) => `.${ending}`) })
  })

  it('reaches only the servers it names, and Ethereum only where a node is set', () => {
    expect(manifest.capabilities).toEqual({})
    expect(UNSTOPPABLE_DECLARATION.uses).toMatchObject([{ code: 'ETH_NET_0_1_READONLY', optional: true }])
    const connect = UNSTOPPABLE_DECLARATION.capabilities?.net?.https?.connect ?? []
    expect(connect.length).toBeGreaterThan(0)
    expect(connect.filter((pattern) => pattern.includes('*') || !pattern.endsWith(':443'))).toEqual([])
    expect(connect.filter((pattern) => pattern.includes('unstoppabledomains'))).toEqual([])
  })

  it('holds its icon, its page and its script, from a source that exists; the entry is the page', () => {
    expect(Object.keys(packet.pages)).toEqual([`/${UNSTOPPABLE_ICON}`, `/${UNSTOPPABLE_ENTRY}`])
    expect(manifest.entry).toBe(UNSTOPPABLE_ENTRY)
    expect(manifest.assets).toEqual([UNSTOPPABLE_ICON, UNSTOPPABLE_SCRIPT_PATH.slice(1)])
    expect(existsSync(join(ROOT, packet.scripts[UNSTOPPABLE_SCRIPT_PATH] as string))).toBe(true)
  })
})
