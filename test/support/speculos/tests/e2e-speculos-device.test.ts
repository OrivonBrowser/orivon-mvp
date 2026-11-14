// The emulated Nano X proving itself against a real kernel and a real Speculos: a virtual USB device with Ledger's ids shows up as a hidraw
// node, an APDU written to it in Ledger's HID framing reaches the Ethereum app, and the app's answer comes back on the same channel. The
// Ethereum app is built the first time (a few minutes), so this is the first spec to run on a new machine. It skips, with the reason in its
// name, where Docker or /dev/uhid is missing; ORIVON_REQUIRE_SPECULOS=1 turns the skip into a failure.
import { open } from 'node:fs/promises'
import { afterEach, expect, it } from 'vitest'
import { NANO_STOP_MS, plugEmulatedNanoX, speculosAvailable } from '../speculos.ts'
import type { EmulatedNanoX } from '../speculos.ts'

const availability = await speculosAvailable()
if (availability !== true && process.env['ORIVON_REQUIRE_SPECULOS'] === '1') throw new Error(`Speculos is required but unavailable: ${availability}`)
const test = availability === true ? it : it.skip
const name = (text: string): string => availability === true ? text : `skipped: ${availability}`

const plugged: EmulatedNanoX[] = []
afterEach(async () => {
  for (const nano of plugged.splice(0)) await nano.stop().catch(() => {})
}, NANO_STOP_MS)

const CHANNEL = 0x1234
const TIMEOUT_MS = 10_000

/** One APDU as Ledger frames it: channel, tag 5, sequence, the length on the first packet; 64-byte packets, each led by a zero report id. */
function packets (apdu: Uint8Array): Buffer[] {
  const out: Buffer[] = []
  const body = Buffer.concat([Buffer.from([apdu.length >> 8, apdu.length & 0xff]), apdu])
  for (let seq = 0, at = 0; at < body.length; seq++) {
    const packet = Buffer.alloc(65)
    packet.set([0, CHANNEL >> 8, CHANNEL & 0xff, 0x05, seq >> 8, seq & 0xff], 0)
    const piece = body.subarray(at, at + 59)
    packet.set(piece, 6)
    at += piece.length
    out.push(packet)
  }
  return out
}

/** Writes `apdu` to the node and reads the whole answer: its data and the status word. */
async function exchange (node: string, apdu: Uint8Array): Promise<{ readonly data: Buffer, readonly status: number }> {
  const handle = await open(`/dev/${node}`, 'r+')
  try {
    for (const packet of packets(apdu)) await handle.write(packet)
    const parts: Buffer[] = []
    let expected = -1
    let received = 0
    for (let seq = 0; expected < 0 || received < expected; seq++) {
      const report = Buffer.alloc(64)
      await Promise.race([
        handle.read(report, 0, 64, null),
        new Promise<never>((_resolve, reject) => setTimeout(() => { reject(new Error(`no answer packet ${String(seq)} within ${String(TIMEOUT_MS)} ms`)) }, TIMEOUT_MS).unref())
      ])
      expect(report.readUInt16BE(0), 'answered on the channel the host chose').toBe(CHANNEL)
      expect(report[2]).toBe(0x05)
      expect(report.readUInt16BE(3)).toBe(seq)
      if (seq === 0) expected = report.readUInt16BE(5)
      const piece = report.subarray(seq === 0 ? 7 : 5).subarray(0, expected - received)
      parts.push(Buffer.from(piece))
      received += piece.length
    }
    const all = Buffer.concat(parts)
    return { data: all.subarray(0, all.length - 2), status: all.readUInt16BE(all.length - 2) }
  } finally {
    await handle.close().catch(() => {})
  }
}

test(name('answers GET_APP_CONFIGURATION from the Ethereum app 1.22.5 in Speculos, through a virtual USB device with Ledger\'s ids'), async () => {
  const nano = await plugEmulatedNanoX({ serial: 'SN-SMOKE' })
  plugged.push(nano)
  const answer = await exchange(nano.device.node, Uint8Array.of(0xe0, 0x06, 0x00, 0x00, 0x00))
  expect(answer.status).toBe(0x9000)
  // Flags, then the version of the app.
  expect([...answer.data.subarray(1, 4)]).toEqual([1, 22, 5])
  expect(await nano.speculos.screen()).toContain('Ethereum')
  await expect.poll(nano.device.logs, { timeout: 5_000 }).toContain('apdu > e006000000')
}, 15 * 60_000)

test(name('answers an address from the seed that Speculos publishes, with nothing on the screen to approve'), async () => {
  const nano = await plugEmulatedNanoX({ serial: 'SN-ADDRESS' })
  plugged.push(nano)
  // GET_ETH_PUBLIC_ADDRESS, m/44'/60'/0'/0/0, no confirmation.
  const path = Buffer.alloc(21)
  path[0] = 5
  path.writeUInt32BE(0x8000002c, 1)
  path.writeUInt32BE(0x8000003c, 5)
  path.writeUInt32BE(0x80000000, 9)
  path.writeUInt32BE(0, 13)
  path.writeUInt32BE(0, 17)
  const answer = await exchange(nano.device.node, Buffer.concat([Buffer.from([0xe0, 0x02, 0x00, 0x00, path.length]), path]))
  expect(answer.status).toBe(0x9000)
  const keyLength = answer.data[0] ?? 0
  const addressLength = answer.data[1 + keyLength] ?? 0
  expect(`0x${answer.data.subarray(2 + keyLength, 2 + keyLength + addressLength).toString().toLowerCase()}`).toBe('0xdad77910dbdfde764fc21fcd4e74d71bbaca6d8d')
}, 15 * 60_000)
