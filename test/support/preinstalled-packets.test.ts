import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { add } from '../../src/integrations/registry-edit.js'
import { keysOf, pageKey } from '../../src/integrations/registry-model.js'
import type { IntegrationEntry } from '../../src/integrations/registry-model.js'
import type { Integration } from '../../src/contracts/index.js'
import { ENS_RECORDS_DECLARATION } from '../../src/packages/ens/records/declaration.js'
import { createPreinstallRecord } from '../../src/main/preinstalled/record.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { EXTENSIONS_PACKET } from '../../src/packages/extensions/main/index.js'
import { BITCOIN_DECLARATION, NODES_ORIGIN, PRICES_DECLARATION } from '../../src/packages/nodes/integration/declaration.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'
import { PACKET_ORIGINS, isPacketExtension, isPacketRow, keepDefaultExtensionOut, keepPacketOut, rowFaultsOfId } from './preinstalled-packets.js'

const folders: string[] = []
const profile = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'orivon-packets-'))
  folders.push(made)
  return made
}
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

describe('what a spec reads of the packets a profile starts with', () => {
  it('takes the packets\' origins and rows from the build\'s list', () => {
    expect(PACKET_ORIGINS).toEqual(PREINSTALLED_PACKETS.map((packet) => originOf(packet)))
    for (const packet of PREINSTALLED_PACKETS) for (const id of packet.ids) expect(isPacketRow({ id: `${originOf(packet)}#${id}` }), `${packet.name} ${id}`).toBe(true)
  })

  it('takes the row a packet\'s declaration brings under an id of its own, which names its record after an @', () => {
    for (const packet of PREINSTALLED_PACKETS) for (const id of packet.ids) expect(isPacketRow({ id: `${originOf(packet)}#${id}@${packet.name}` }), `${packet.name} ${id}`).toBe(true)
  })

  it('does not take a row a spec installed for a packet\'s, not even at a packet\'s origin when the id is not one the packet lists', () => {
    expect(isPacketRow({ id: 'https://site.example#node' })).toBe(false)
    expect(isPacketRow({ id: `${PACKET_ORIGINS[0] as string}#not-listed` })).toBe(false)
    expect(isPacketRow({ id: `${PACKET_ORIGINS[0] as string}#not-listed@record` })).toBe(false)
    expect(isPacketRow({ id: 'https://site.example#node@record' })).toBe(false)
  })

  it('tells an extension a packet carries by the site it came from', () => {
    const carried = { source: { kind: 'site', origin: originOf(EXTENSIONS_PACKET), declarationId: 'x', crxPath: 'x.crx', hash: 'h' } }
    expect(isPacketExtension(carried as unknown as Parameters<typeof isPacketExtension>[0])).toBe(true)
    expect(isPacketExtension({ source: { kind: 'site', origin: 'https://site.example', declarationId: 'x', crxPath: 'x.crx', hash: 'h' } } as unknown as Parameters<typeof isPacketExtension>[0])).toBe(false)
    expect(isPacketExtension({ source: { kind: 'unpacked', from: '/somewhere' } } as unknown as Parameters<typeof isPacketExtension>[0])).toBe(false)
  })
})

describe('a profile whose first start leaves a packet out', () => {
  it('is a profile the first start does not add the packet to, and adds the other packets to', () => {
    const userData = profile()
    keepDefaultExtensionOut(userData)
    const record = createPreinstallRecord({ userData })
    expect(record.mayTry(originOf(EXTENSIONS_PACKET))).toBe(false)
    for (const packet of PREINSTALLED_PACKETS.filter((each) => each.name !== EXTENSIONS_PACKET.name)) expect(record.mayTry(originOf(packet)), packet.name).toBe(true)
  })

  it('keeps what the record already held of the other packets, and one entry for the packet', () => {
    const userData = profile()
    const [first, second] = PREINSTALLED_PACKETS as readonly [typeof EXTENSIONS_PACKET, typeof EXTENSIONS_PACKET]
    keepPacketOut(userData, first)
    keepPacketOut(userData, second)
    keepPacketOut(userData, first)
    const record = createPreinstallRecord({ userData })
    expect(record.mayTry(originOf(first))).toBe(false)
    expect(record.mayTry(originOf(second))).toBe(false)
    expect(record.triesOf(originOf(first))).toBe(1)
  })
})

describe('the rows an added integration holds under its id', () => {
  const HASH = 'a'.repeat(64)
  /** The rows the registry writes for the declaration, one add for each key it lists, as the install makes them. */
  const rowsOf = (declaration: Integration, keys: readonly string[] = keysOf(declaration)): IntegrationEntry[] => keys.reduce<IntegrationEntry[]>((entries, key) => {
    const edit = add(entries, { builtIn: false, origin: NODES_ORIGIN, declaration, declarationHash: HASH, key, installedAt: 1 })
    if (!edit.ok) throw new Error(`the add of ${key} was refused: ${edit.reason}`)
    return [...edit.entries]
  }, [])
  const PRICES = `${NODES_ORIGIN}#${PRICES_DECLARATION.id}`
  const BITCOIN = `${NODES_ORIGIN}#${BITCOIN_DECLARATION.id}`

  it('is one row for a node of one code and one for each code of a node of two, which is two rows under one id', () => {
    expect(rowFaultsOfId(rowsOf(BITCOIN_DECLARATION), BITCOIN)).toEqual([])
    const prices = rowsOf(PRICES_DECLARATION)
    expect(prices.filter((row) => row.id === PRICES).map((row) => row.key)).toEqual(['ETH_PRICE_0_1', 'BTC_PRICE_0_1'])
    expect(rowFaultsOfId(prices, PRICES)).toEqual([])
  })

  it('names the id that holds no row, and a code of the declaration that has none', () => {
    expect(rowFaultsOfId(rowsOf(BITCOIN_DECLARATION), PRICES)).toEqual(['no row'])
    expect(rowFaultsOfId(rowsOf(PRICES_DECLARATION, ['ETH_PRICE_0_1']), PRICES)).toEqual(['no row for BTC_PRICE_0_1'])
  })

  it('names a code held twice, and a row for a code the declaration does not list', () => {
    const prices = rowsOf(PRICES_DECLARATION)
    expect(rowFaultsOfId([...prices, prices[0] as IntegrationEntry], PRICES)).toEqual(['ETH_PRICE_0_1 twice'])
    expect(rowFaultsOfId([...prices, { ...(prices[0] as IntegrationEntry), key: 'OTHER_0_1' }], PRICES)).toEqual(['a row for OTHER_0_1, which the declaration does not list'])
  })

  it('takes the page key of a dashboard that is its package\'s page for the key its declaration lists, and no other', () => {
    const RECORDS = `${NODES_ORIGIN}#${ENS_RECORDS_DECLARATION.id}`
    expect(rowFaultsOfId(rowsOf(ENS_RECORDS_DECLARATION, [pageKey(ENS_RECORDS_DECLARATION.id)]), RECORDS)).toEqual([])
    expect(rowFaultsOfId(rowsOf(ENS_RECORDS_DECLARATION), RECORDS)).toEqual([])
    expect(rowFaultsOfId(rowsOf(ENS_RECORDS_DECLARATION).map((row) => ({ ...row, key: 'page:other' })), RECORDS)).toEqual(['no row for dashboard', 'a row for page:other, which the declaration does not list'])
  })

  it('names rows that are not of one declaration, and a built-in row, which holds no declaration', () => {
    const [first, second] = rowsOf(PRICES_DECLARATION) as [IntegrationEntry, IntegrationEntry]
    expect(rowFaultsOfId([first, { ...second, declarationHash: 'b'.repeat(64) }], PRICES)).toEqual(['rows of two declarations'])
    expect(rowFaultsOfId([{ id: PRICES, type: 'network-node', key: 'ETH_PRICE_0_1', builtIn: true, name: 'a built-in', scope: 'browser', state: 'on', order: 0 }], PRICES)).toEqual(['a row that holds no declaration'])
  })
})
