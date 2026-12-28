import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { gatewayRefusalOf } from '../../../../main/integrations/gateway-claims.js'
import { ROOT } from '../../../tests/privilege-scan.js'
import { WEI_PACKET } from '../index.js'
import { packet } from '../../packet.js'
import { NAMES_CODE, WEI_DECLARATION, WEI_DECLARATION_ID, WEI_ENTRY, WEI_ICON, WEI_NAMESPACE, WEI_PACKAGE, WEI_SCRIPT_PATH } from '../../integration/declaration.js'

const paths = [...Object.keys(packet.pages).map((path) => path.slice(1)), WEI_SCRIPT_PATH.slice(1)]
const manifest = JSON.parse(packet.manifest(paths)) as { id: string, entry: string, assets: string[], capabilities: unknown, integrations: unknown[] }

describe('the .wei packet', () => {
  it('is the package orivon.wei at wei.orivon.eth, and declares the id its listing names', () => {
    expect(WEI_PACKET).toMatchObject({ name: 'wei', address: 'wei.orivon.eth', ids: [WEI_DECLARATION_ID], publisher: { kind: 'owner' } })
    expect(manifest.id).toBe(WEI_PACKAGE)
    expect(manifest.integrations).toEqual([JSON.parse(JSON.stringify(WEI_DECLARATION))])
  })

  it('declares a name resolver of .wei that answers NAMES_0_1, reads with the Ethereum read code alone, and holds the wei.limo gateway', () => {
    expect(WEI_DECLARATION).toMatchObject({ type: 'name-resolution', hosting: 'worker', namespaces: [WEI_NAMESPACE], codes: [NAMES_CODE], gateways: [{ host: 'wei.limo', namespace: '.wei' }] })
    expect(WEI_DECLARATION.uses?.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY'])
    expect(manifest.capabilities).toEqual({})
    // The install would refuse a public suffix or a host another resolver claims.
    expect(gatewayRefusalOf(WEI_DECLARATION, [{ host: 'eth.limo', by: 'ENS' }, { host: 'eth.link', by: 'ENS' }])).toBeUndefined()
  })

  it('holds its icon and its script, from a source that exists; the entry is the script', () => {
    expect(Object.keys(packet.pages)).toEqual([`/${WEI_ICON}`])
    expect(WEI_DECLARATION.entry).toBe(WEI_SCRIPT_PATH.slice(1))
    expect(manifest.entry).toBe(WEI_ENTRY)
    expect(manifest.assets).toEqual([WEI_ICON])
    expect(existsSync(join(ROOT, packet.scripts[WEI_SCRIPT_PATH] as string))).toBe(true)
  })
})
