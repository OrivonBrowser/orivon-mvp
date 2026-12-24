import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { afterEach, describe, expect, it } from 'vitest'
import type { Datagram, IpFamily } from '../../../contracts/index.js'
import type { SendOutcome } from '../../broker-contracts.js'
import { createHopLimitedSend, usualHopLimit } from '../udp-hop-limit.js'
import { bindUdp } from '../udp-adapter.js'

// A datagram's own hop limit. The first half drives the ordering against a
// fake socket whose sends finish when the test says; the second reads the
// limit each packet really arrived with, through a Python receiver (Node
// cannot ask for it), on Linux and macOS.

function datagram (name: string, ttl?: number): Datagram {
  return { data: Buffer.from(name), address: '127.0.0.1', port: 9, family: 'IPv4', ...(ttl === undefined ? {} : { ttl }) }
}

function fake (): { send: (d: Datagram) => Promise<SendOutcome>, log: string[], finish: () => Promise<void>, close: () => void, refuseSetTtl: () => void } {
  const log: string[] = []
  const pending: Array<() => void> = []
  let ttl = 64
  let multicastTtl = 1
  let refuse = false
  const send = createHopLimitedSend(
    {
      setTTL: (value) => { if (refuse) throw Object.assign(new Error('x'), { code: 'EBADF' }); ttl = value; return value },
      setMulticastTTL: (value) => { multicastTtl = value; return value }
    },
    'ipv4',
    async (d) => await new Promise((resolve) => {
      const name = Buffer.from(d.data).toString()
      const limit = (): number => d.address.startsWith('224.') ? multicastTtl : ttl
      log.push(`start ${name} ${String(limit())}`)
      // What the system reads is the setting when the packet leaves, not when it was asked for.
      pending.push(() => { log.push(`left ${name} ${String(limit())}`); resolve({ sent: true }) })
    }),
    () => 64
  )
  const finish = async (): Promise<void> => {
    for (const one of pending.splice(0)) one()
    await new Promise((resolve) => setImmediate(resolve))
  }
  return { send, log, finish, close: send.close, refuseSetTtl: () => { refuse = true } }
}

describe('createHopLimitedSend', () => {
  it('sends a plain datagram at once, several at a time', () => {
    const socket = fake()
    void socket.send(datagram('a'))
    void socket.send(datagram('b'))
    expect(socket.log).toEqual(['start a 64', 'start b 64'])
  })

  it('sends a limited datagram alone, so two in a row cannot swap and the next has the usual limit', async () => {
    const socket = fake()
    const all = [socket.send(datagram('a')), socket.send(datagram('b', 3)), socket.send(datagram('c')), socket.send(datagram('d', 7)), socket.send(datagram('e'))]
    expect(socket.log).toEqual(['start a 64'])
    for (let i = 0; i < 5; i++) await socket.finish()
    expect(socket.log.filter((line) => line.startsWith('left'))).toEqual(['left a 64', 'left b 3', 'left c 64', 'left d 7', 'left e 64'])
    expect(await Promise.all(all)).toEqual(Array.from({ length: 5 }, () => ({ sent: true })))
  })

  it('gives a group its own limit, and puts it back to 1', async () => {
    const socket = fake()
    const group = (name: string, ttl?: number): Datagram => ({ ...datagram(name, ttl), address: '224.0.0.251' })
    const all = [socket.send(group('a', 4)), socket.send(group('b'))]
    for (let i = 0; i < 2; i++) await socket.finish()
    await Promise.all(all)
    expect(socket.log.filter((line) => line.startsWith('left'))).toEqual(['left a 4', 'left b 1'])
  })

  it('asks for the usual limit once for the socket, however many limited datagrams it sends', async () => {
    let asked = 0
    const send = createHopLimitedSend({ setTTL: (value) => value, setMulticastTTL: (value) => value }, 'ipv4', async () => ({ sent: true }), () => { asked += 1; return 64 })
    await Promise.all([send(datagram('a', 3)), send(datagram('b', 4)), send(datagram('c', 5))])
    expect(asked).toBe(1)
  })

  it('refuses a limit outside 1 to 255 without sending, and one the socket refuses', async () => {
    const socket = fake()
    for (const ttl of [0, 256, -1, 1.5, Number.NaN, '4' as unknown as number]) {
      expect(await socket.send(datagram('x', ttl))).toEqual({ sent: false, code: 'invalid' })
    }
    socket.refuseSetTtl()
    expect(await socket.send(datagram('y', 4))).toEqual({ sent: false, code: 'invalid', platformCode: 'EBADF' })
    expect(socket.log).toEqual([])
  })
})

describe('createHopLimitedSend when its socket closes', () => {
  // A closed node:dgram socket reports no send it had not made yet.
  it('answers closed to what is in flight, to what waits and to what is given after, and starts none of them', async () => {
    const socket = fake()
    const given = [socket.send(datagram('a', 3)), socket.send(datagram('b')), socket.send(datagram('c', 4))]
    socket.close()
    given.push(socket.send(datagram('d')), socket.send(datagram('e', 5)))
    expect(await Promise.all(given)).toEqual(Array.from({ length: 5 }, () => ({ sent: false, code: 'closed' })))
    await socket.finish()
    expect(socket.log.filter((line) => line.startsWith('start'))).toEqual(['start a 3'])
  })

  it('leaves the usual limit off a socket that is gone, and answers what the system says of the next datagram', async () => {
    let gone = false
    const send = createHopLimitedSend({ setTTL: (value) => { if (gone) throw new TypeError('no handle'); return value }, setMulticastTTL: (value) => value }, 'ipv4', async () => { gone = true; return { sent: true } }, () => 64)
    expect(await send(datagram('a', 3))).toEqual({ sent: true })
    expect(await send(datagram('b', 3))).toEqual({ sent: false, code: 'invalid' })
  })
})

describe('a limit on an IPv6 socket on Windows', () => {
  it('is refused by name and sends nothing, since the runtime takes the value and sends the usual one', async () => {
    const sent: string[] = []
    const send = createHopLimitedSend({ setTTL: (value) => value, setMulticastTTL: (value) => value }, 'ipv6', async (one) => { sent.push(new TextDecoder().decode(one.data)); return { sent: true } }, () => 128, 'win32')
    expect(await send(datagram('limited', 3))).toEqual({ sent: false, code: 'invalid', platformCode: 'ENOTSUP' })
    expect(await send(datagram('plain'))).toEqual({ sent: true })
    expect(sent).toEqual(['plain'])
  })
})

describe('usualHopLimit', () => {
  it("is Linux's configured value, 128 on Windows, 64 elsewhere and when unreadable", () => {
    expect(usualHopLimit('ipv4', 'linux', () => '65\n')).toBe(65)
    expect(usualHopLimit('ipv6', 'linux', (path) => path.includes('ipv6') ? '63' : '1')).toBe(63)
    expect(usualHopLimit('ipv4', 'linux', () => { throw new Error('no /proc') })).toBe(64)
    expect(usualHopLimit('ipv4', 'win32')).toBe(128)
    expect(usualHopLimit('ipv6', 'darwin')).toBe(64)
  })
})

const RECEIVER = `
import socket, sys
v6 = sys.argv[1] == '::1'
mac = sys.platform == 'darwin'
s = socket.socket(socket.AF_INET6 if v6 else socket.AF_INET, socket.SOCK_DGRAM)
if v6: s.setsockopt(socket.IPPROTO_IPV6, 37 if mac else 51, 1)
else: s.setsockopt(socket.IPPROTO_IP, 24 if mac else 12, 1)
s.bind((sys.argv[1], 0))
s.settimeout(10)
print(s.getsockname()[1], flush=True)
for _ in range(int(sys.argv[2])):
    data, ancillary, _, _ = s.recvmsg(100, 100)
    print(data.decode(), int.from_bytes(ancillary[0][2], sys.byteorder), flush=True)
`

const PYTHON = process.platform !== 'win32' && spawnSync('python3', ['-c', 'import socket; socket.socket.recvmsg']).status === 0

const closers: Array<() => Promise<unknown> | unknown> = []
afterEach(async () => { for (const close of closers.splice(0)) await close() })

describe.skipIf(!PYTHON)('the limit each packet arrives with', () => {
  for (const [family, host] of [['ipv4', '127.0.0.1'], ['ipv6', '::1'], ['both', '127.0.0.1'], ['both', '::1']] as ReadonlyArray<[IpFamily, string]>) {
    it(`family ${family} to ${host}: the one asked for, then the usual one again, however the sends are queued`, async () => {
      const receiver = spawn('python3', ['-c', RECEIVER, host, '5'], { stdio: ['ignore', 'pipe', 'inherit'] })
      closers.push(() => { receiver.kill() })
      const lines = createInterface({ input: receiver.stdout })[Symbol.asyncIterator]()
      const port = Number((await lines.next()).value)
      const socket = await bindUdp([{ lo: 20000, hi: 60000 }], new AbortController().signal, 'local', undefined, family)
      closers.push(async () => { await socket.destroy('closed') })

      const send = async (name: string, ttl?: number): Promise<SendOutcome> => await socket.send({ ...datagram(name, ttl), address: host, port })
      await Promise.all([send('a'), send('b', 3), send('c'), send('d', 255), send('e')])

      const usual = usualHopLimit(host.includes(':') ? 'ipv6' : 'ipv4')
      const got: string[] = []
      for (let i = 0; i < 5; i++) got.push(String((await lines.next()).value))
      expect(got).toEqual([`a ${String(usual)}`, 'b 3', `c ${String(usual)}`, 'd 255', `e ${String(usual)}`])
    })
  }
})
