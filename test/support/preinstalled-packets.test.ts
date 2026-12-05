import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createPreinstallRecord } from '../../src/main/preinstalled/record.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { EXTENSIONS_PACKET } from '../../src/packages/extensions/main/index.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'
import { PACKET_ORIGINS, isPacketExtension, isPacketRow, keepDefaultExtensionOut, keepPacketOut } from './preinstalled-packets.js'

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

  it('does not take a row a spec installed for a packet\'s, not even at a packet\'s origin when the id is not one the packet lists', () => {
    expect(isPacketRow({ id: 'https://site.example#node' })).toBe(false)
    expect(isPacketRow({ id: `${PACKET_ORIGINS[0] as string}#not-listed` })).toBe(false)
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
