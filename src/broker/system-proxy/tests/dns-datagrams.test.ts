import { describe, expect, it } from 'vitest'
import type { Datagram } from '../../../contracts/index.js'
import type { NamesOverHttps } from '../way.js'
import { MAX_QUESTIONS } from '../../route/dns-questions.js'
import { dnsOnlySocket } from '../dns-datagrams.js'

const ANSWER = [0x81, 0x80, 0, 1, 0, 0, 0, 0, 0, 0]
const question = (id: number): Uint8Array => new Uint8Array([id, 7, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 97, 0, 0, 16, 0, 1])
const to = (data: Uint8Array, port = 53, address = '1.1.1.1'): Datagram => ({ data, address, port, family: 'IPv4' })
const bound = (ask: NamesOverHttps['ask'], ranges = [{ lo: 5_000, hi: 5_000 }]): ReturnType<typeof dnsOnlySocket> => dnsOnlySocket(ask, ranges)

describe('the DNS questions of an integration behind a proxy', () => {
  it('are asked in the same bytes, and the answer comes back from the resolver that was named, under the question\'s own id', async () => {
    const asked: Uint8Array[] = []
    const socket = bound(async (sent) => { asked.push(sent); return new Uint8Array([0, 0, ...ANSWER]) })
    const mine = question(9)
    expect(await socket.send(to(mine))).toEqual({ sent: true })
    mine.fill(0)
    const { value } = await socket.readable.getReader().read()
    expect(value).toEqual(to(new Uint8Array([9, 7, ...ANSWER])))
    expect(asked).toEqual([question(9)])
  })

  it('are the only datagrams there are: another port, an address of a network of one\'s own, something that is no question and one too many are refused, and nothing is asked', async () => {
    let asked = 0
    const socket = bound(async () => { asked += 1; return await new Promise<undefined>(() => {}) })
    expect(await socket.send(to(question(1), 4001))).toEqual({ sent: false, code: 'denied' })
    for (const address of ['127.0.0.1', '192.168.1.1', '::1', 'resolver.test']) expect(await socket.send(to(question(1), 53, address)), address).toEqual({ sent: false, code: 'denied' })
    expect(await socket.send(to(new Uint8Array(3)))).toEqual({ sent: false, code: 'invalid' })
    expect(await socket.send(to(new Uint8Array(2_000)))).toEqual({ sent: false, code: 'invalid' })
    expect(asked).toBe(0)
    for (let sent = 0; sent < MAX_QUESTIONS; sent += 1) expect(await socket.send(to(question(sent)))).toEqual({ sent: true })
    expect(await socket.send(to(question(1)))).toEqual({ sent: false, code: 'limit' })
  })

  it('that get no answer, or one too short to be one, say nothing, as a lost datagram does', async () => {
    const answers = [undefined, new Uint8Array(3), new Uint8Array([0, 0, ...ANSWER])]
    const socket = bound(async () => answers.shift())
    for (const id of [1, 2, 3]) await socket.send(to(question(id)))
    expect((await socket.readable.getReader().read()).value?.data[0]).toBe(3)
  })

  it('end with the socket: what is still being asked is dropped, the stream closes and nothing more is taken', async () => {
    let aborted = false
    const socket = bound(async (_question, ended) => await new Promise<undefined>((_resolve, reject) => { ended.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) }) }))
    await socket.send(to(question(1)))
    await socket.destroy('closed')
    expect(aborted).toBe(true)
    expect(await socket.readable.getReader().read()).toEqual({ done: true, value: undefined })
    expect(await socket.send(to(question(1)))).toEqual({ sent: false, code: 'closed' })
  })

  it('come from a port of the ranges the holder may bind', () => {
    const ask = async (): Promise<undefined> => undefined
    const told = [1, 2, 3].map(() => bound(ask, [{ lo: 6_000, hi: 6_001 }]).localPort)
    expect(new Set(told)).toEqual(new Set([6_000, 6_001]))
  })
})
