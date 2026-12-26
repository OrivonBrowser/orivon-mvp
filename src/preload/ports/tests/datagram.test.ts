import { describe, expect, it, vi } from 'vitest'
import { createDatagramPort } from '../datagram.js'
import type { WireDatagram } from '../datagram.js'
import type { PortLike } from '../socket.js'
import { packDatagrams } from '../../../shared/datagram-batch.js'
import { DATAGRAM_CREDIT_COALESCE } from '../../../contracts/ipc.js'

// The isolated-world end of the datagram relay. Driven through a fake port,
// the same way ports/tests/socket.test.ts drives its own.

function fakePort (): PortLike & { readonly sent: unknown[], emit: (message: unknown) => void, closed: () => boolean } {
  const sent: unknown[] = []
  let listener: ((message: unknown) => void) | undefined
  let isClosed = false
  return {
    sent,
    postMessage: (message) => { sent.push(message) },
    onMessage: (cb) => { listener = cb },
    close: () => { isClosed = true },
    emit: (message) => { listener?.(message) },
    closed: () => isClosed
  }
}

function datagram (byteLength = 4): WireDatagram {
  return { data: new Uint8Array(byteLength), address: '93.184.216.34', port: 6881, family: 'IPv4' }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('createDatagramPort -- inbound', () => {
  it('hands each datagram to the consumer whole', () => {
    const port = fakePort()
    const received: WireDatagram[] = []
    const dp = createDatagramPort({ handleId: 'h1', port })
    dp.onDatagram((d) => { received.push(d) })

    port.emit({
      kind: 'datagram', handleId: 'h1', data: new Uint8Array([7]),
      address: '10.0.0.9', port: 1234, family: 'IPv4', dropped: 0
    })

    expect(received).toEqual([{ data: new Uint8Array([7]), address: '10.0.0.9', port: 1234, family: 'IPv4' }])
  })

  it('tracks the running inbound drop total off delivered datagrams', () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })
    const seen: Array<[number, number]> = []
    dp.onDropped((inbound, outbound) => { seen.push([inbound, outbound]) })

    port.emit({
      kind: 'datagram', handleId: 'h1', data: new Uint8Array([1]),
      address: 'a', port: 1, family: 'IPv4', dropped: 5
    })

    expect(seen).toEqual([[5, 0]])
  })

  it('tracks it from a standalone drop report too, which is the overload case', () => {
    // When everything is being dropped there is no datagram left to carry the
    // count -- which is the exact moment the app most wants it.
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })
    const seen: Array<[number, number]> = []
    dp.onDropped((inbound, outbound) => { seen.push([inbound, outbound]) })

    port.emit({ kind: 'datagram-dropped', handleId: 'h1', dropped: 9 })

    expect(seen).toEqual([[9, 0]])
  })

  it('never lets the drop total go backwards', () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })
    const seen: Array<[number, number]> = []
    dp.onDropped((inbound, outbound) => { seen.push([inbound, outbound]) })

    port.emit({ kind: 'datagram-dropped', handleId: 'h1', dropped: 9 })
    port.emit({ kind: 'datagram-dropped', handleId: 'h1', dropped: 3 })

    expect(seen).toEqual([[9, 0]])
  })

  it('a message for a different handleId is ignored, matching socket.ts\'s own guard', () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })
    const received: WireDatagram[] = []
    dp.onDatagram((d) => { received.push(d) })

    port.emit({
      kind: 'datagram', handleId: 'someone-else', data: new Uint8Array([9]),
      address: '10.0.0.9', port: 1234, family: 'IPv4', dropped: 0
    })

    expect(received).toEqual([])
  })

  it('a malformed message (not an object, or null) is ignored rather than throwing', () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })
    const received: WireDatagram[] = []
    dp.onDatagram((d) => { received.push(d) })

    expect(() => { port.emit(null) }).not.toThrow()
    expect(() => { port.emit('not an object') }).not.toThrow()
    expect(received).toEqual([])
  })
})

describe('createDatagramPort -- credit', () => {
  it('coalesces small consumption reports rather than sending one each', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    dp.reportConsumed(1, 10)
    dp.reportConsumed(1, 20)
    await settle()

    expect(port.sent).toEqual([
      { kind: 'datagram-credit', handleId: 'h1', datagramsConsumed: 2, bytesConsumed: 30 }
    ])
  })

  it('flushes immediately once the coalescing threshold is reached', () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    dp.reportConsumed(DATAGRAM_CREDIT_COALESCE, 100)

    expect(port.sent).toHaveLength(1)
  })

  it('ignores a non-positive report rather than sending an empty credit', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    dp.reportConsumed(0, 0)
    await settle()

    expect(port.sent).toHaveLength(0)
  })
})

describe('createDatagramPort -- outbound', () => {
  it('posts a send message for each datagram', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    await dp.send(datagram())

    expect(port.sent).toEqual([expect.objectContaining({ kind: 'send', handleId: 'h1', port: 6881 })])
  })

  it('sends only the datagram\'s own bytes, not the buffer it is a view of', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })
    const whole = new Uint8Array([1, 2, 3, 4, 5, 6])

    await dp.send({ ...datagram(), data: whole.subarray(2, 4) })

    const sent = (port.sent[0] as { data: Uint8Array }).data
    expect([...sent]).toEqual([3, 4])
    expect(sent.buffer.byteLength).toBe(2)
  })

  it('blocks once the outbound window is full, and resumes on an ack', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, windowDatagrams: 2 })

    await dp.send(datagram())
    await dp.send(datagram())
    let third = false
    const pending = dp.send(datagram()).then(() => { third = true })
    await settle()
    expect(third).toBe(false)

    port.emit({ kind: 'send-ack', handleId: 'h1', datagramsAccepted: 2 })
    await pending

    expect(third).toBe(true)
  })

  // A87: the app's writable can only report a rejection by erroring the
  // stream, and a DHT peer list routinely names addresses outside a grant.
  it('resolves a refused send rather than rejecting it', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, windowDatagrams: 1 })

    await expect(dp.send(datagram())).resolves.toBeUndefined()
    port.emit({ kind: 'send-failed', handleId: 'h1', code: 'denied', dropped: 1 })

    await expect(dp.send(datagram())).resolves.toBeUndefined()
  })

  it('counts a refusal and releases its window slot', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, windowDatagrams: 1 })
    const seen: Array<[number, number]> = []
    dp.onDropped((inbound, outbound) => { seen.push([inbound, outbound]) })

    await dp.send(datagram())
    port.emit({ kind: 'send-failed', handleId: 'h1', code: 'denied', dropped: 1, address: '93.184.216.34', port: 6881 })
    await dp.send(datagram())

    expect(seen).toEqual([[0, 1]])
    expect(port.sent.filter((m) => (m as { kind?: string }).kind === 'send')).toHaveLength(2)
  })

  // A87: the counter above tells a developer who thinks to check it; this is
  // what actually tells the app which of its own writes was refused and why.
  it('fires onRefusal with the destination and code the broker refused', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, windowDatagrams: 1 })
    const refusals: Array<{ address: string, port: number, code: string }> = []
    dp.onRefusal((r) => { refusals.push(r) })

    await dp.send(datagram())
    port.emit({ kind: 'send-failed', handleId: 'h1', code: 'denied', dropped: 1, address: '10.0.0.5', port: 4321 })

    expect(refusals).toEqual([{ address: '10.0.0.5', port: 4321, code: 'denied' }])
  })
})

describe('createDatagramPort -- terminal states', () => {
  it('resolves closed on a clean end', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    port.emit({ kind: 'end', handleId: 'h1' })

    await expect(dp.closed).resolves.toBeUndefined()
  })

  it('rejects closed on an abrupt end, carrying the code', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    port.emit({ kind: 'end', handleId: 'h1', code: 'reset' })

    await expect(dp.closed).rejects.toMatchObject({ code: 'reset' })
  })

  it('reports the port going silent with sends outstanding', async () => {
    const port = fakePort()
    const onFatal = vi.fn()
    const dp = createDatagramPort({ handleId: 'h1', port, silenceTimeoutMs: 10 })
    dp.onFatal(onFatal)

    await dp.send(datagram())
    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(onFatal).toHaveBeenCalledWith('timeout')
    await expect(dp.closed).rejects.toMatchObject({ code: 'timeout' })
  })

  it('does not call a port silent that keeps answering, however long something is in flight', () => {
    vi.useFakeTimers()
    try {
      const port = fakePort()
      const onFatal = vi.fn()
      const dp = createDatagramPort({ handleId: 'h1', port, silenceTimeoutMs: 100 })
      dp.onFatal(onFatal)
      dp.closed.catch(() => {})

      void dp.send(datagram())
      for (let sent = 0; sent < 10; sent++) {
        vi.advanceTimersByTime(60)
        void dp.send(datagram())
        port.emit(sent % 2 === 0
          ? { kind: 'send-ack', handleId: 'h1', datagramsAccepted: 1 }
          : { kind: 'send-failed', handleId: 'h1', address: '93.184.216.34', port: 6881, code: 'unreachable', dropped: 1 })
      }
      expect(onFatal).not.toHaveBeenCalled()

      vi.advanceTimersByTime(101)
      expect(onFatal).toHaveBeenCalledWith('timeout')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not arm the silence timer when nothing is outstanding', async () => {
    const port = fakePort()
    const onFatal = vi.fn()
    const dp = createDatagramPort({ handleId: 'h1', port, silenceTimeoutMs: 10 })
    dp.onFatal(onFatal)

    await dp.send(datagram())
    port.emit({ kind: 'send-ack', handleId: 'h1', datagramsAccepted: 1 })
    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(onFatal).not.toHaveBeenCalled()
  })

  it('sends nothing more after dispose()', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    dp.dispose()
    await dp.send(datagram())
    dp.reportConsumed(5, 50)
    await settle()

    expect(port.sent).toHaveLength(0)
  })

  // D3: releaseAll() wakes every waiting send() at once via a single loop,
  // so each one's post-await check must see every termination reason, not
  // just dispose() -- otherwise a send queued behind a full window posts to
  // a port that has already gone silent.
  it('does not post queued sends once the silence timeout fires', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, windowDatagrams: 1, silenceTimeoutMs: 10 })

    await dp.send(datagram())
    let secondSettled = false
    let thirdSettled = false
    const second = dp.send(datagram()).then(() => { secondSettled = true })
    const third = dp.send(datagram()).then(() => { thirdSettled = true })
    await settle()
    expect(secondSettled).toBe(false)
    expect(thirdSettled).toBe(false)

    await new Promise((resolve) => setTimeout(resolve, 40))
    await second
    await third

    expect(secondSettled).toBe(true)
    expect(thirdSettled).toBe(true)
    expect(port.sent.filter((m) => (m as { kind?: string }).kind === 'send')).toHaveLength(1)
  })

  it('does not post queued sends once the port ends', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, windowDatagrams: 1 })

    await dp.send(datagram())
    let secondSettled = false
    let thirdSettled = false
    const second = dp.send(datagram()).then(() => { secondSettled = true })
    const third = dp.send(datagram()).then(() => { thirdSettled = true })
    await settle()
    expect(secondSettled).toBe(false)
    expect(thirdSettled).toBe(false)

    port.emit({ kind: 'end', handleId: 'h1' })
    await second
    await third

    expect(secondSettled).toBe(true)
    expect(thirdSettled).toBe(true)
    expect(port.sent.filter((m) => (m as { kind?: string }).kind === 'send')).toHaveLength(1)
  })

  it('does not re-fire onReadEnd if a genuine end arrives after the silence timeout already terminated the port', async () => {
    // A local silence timeout and a genuine 'end' racing describe the same
    // socket reaching a terminal state twice from two different sources --
    // onReadEnd promises to fire once, and settleClosed's own outcome (here,
    // the timeout's rejection) must not be overwritten by whichever arrives second.
    const port = fakePort()
    const onReadEnd = vi.fn()
    const dp = createDatagramPort({ handleId: 'h1', port, silenceTimeoutMs: 10 })
    dp.onReadEnd(onReadEnd)

    await dp.send(datagram())
    await new Promise((resolve) => setTimeout(resolve, 40))

    port.emit({ kind: 'end', handleId: 'h1' })

    expect(onReadEnd).not.toHaveBeenCalled()
    await expect(dp.closed).rejects.toMatchObject({ code: 'timeout' })
  })

  it('resolves closed once dispose() runs, even with nothing else having happened', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    dp.dispose()

    await expect(dp.closed).resolves.toBeUndefined()
  })

  it('is idempotent -- disposing twice does not throw', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    dp.dispose()
    expect(() => { dp.dispose() }).not.toThrow()

    await expect(dp.closed).resolves.toBeUndefined()
  })

  it('ignores a byte-path message that lands on a datagram port', () => {
    const port = fakePort()
    const received: WireDatagram[] = []
    const dp = createDatagramPort({ handleId: 'h1', port })
    dp.onDatagram((d) => { received.push(d) })

    port.emit({ kind: 'data', handleId: 'h1', chunk: new Uint8Array([1]) })

    expect(received).toHaveLength(0)
  })
})

describe('createDatagramPort -- a send that never reaches the port', () => {
  it('rejects invalid when the datagram cannot be posted, and holds no window slot or silence timer for it', async () => {
    const port = fakePort()
    let refuse = true
    const realPost = port.postMessage
    port.postMessage = (message) => {
      if (refuse) throw new DOMException('could not be cloned', 'DataCloneError')
      realPost(message)
    }
    const onFatal = vi.fn()
    const dp = createDatagramPort({ handleId: 'h1', port, windowDatagrams: 1, silenceTimeoutMs: 10 })
    dp.onFatal(onFatal)

    await expect(dp.send(datagram())).rejects.toMatchObject({ code: 'invalid' })
    refuse = false
    await dp.send(datagram()) // would block forever if the failed send still held the only slot
    port.emit({ kind: 'send-ack', handleId: 'h1', datagramsAccepted: 1 })
    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(port.sent).toHaveLength(1)
    expect(onFatal).not.toHaveBeenCalled()
  })

  it('an invalid refusal from the broker releases the slot like any other refusal', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, windowDatagrams: 1 })

    await dp.send(datagram())
    port.emit({ kind: 'send-failed', handleId: 'h1', code: 'invalid', dropped: 1, address: '93.184.216.34', port: 0 })
    await dp.send(datagram())

    expect(port.sent).toHaveLength(2)
  })
})

describe('createDatagramPort -- ttl', () => {
  it('posts the TTL only when the datagram names one', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })

    await dp.send({ ...datagram(), ttl: 5 })
    await dp.send(datagram())

    expect(port.sent[0]).toMatchObject({ ttl: 5 })
    expect(port.sent[1]).not.toHaveProperty('ttl')
  })
})

describe('createDatagramPort -- batches', () => {
  it('hands a batch on as it came, and its drop total first', () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })
    const seen: unknown[] = []
    dp.onDropped((inbound) => { seen.push(inbound) })
    dp.onDatagrams((data, peers) => { seen.push([data, peers]) })
    const batch = packDatagrams([datagram(), datagram()])
    port.emit({ kind: 'datagrams', handleId: 'h1', ...batch, dropped: 3 })
    port.emit({ kind: 'datagrams', handleId: 'another', ...batch, dropped: 9 })
    expect(seen).toEqual([3, [batch.data, batch.peers]])
  })

  it('posts a batch as one message and says how much of the window each answer gives back', () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port })
    const settled: number[] = []
    dp.onSettled((count) => { settled.push(count) })
    const { data, peers } = packDatagrams([datagram(), datagram(), datagram()])
    dp.sendMany(data, peers, 3)
    expect(port.sent).toEqual([{ kind: 'send-many', handleId: 'h1', data, peers }])
    port.emit({ kind: 'send-ack', handleId: 'h1', datagramsAccepted: 2 })
    port.emit({ kind: 'send-failed', handleId: 'h1', code: 'denied', dropped: 1, address: 'a', port: 1 })
    expect(settled).toEqual([2, 1])
  })

  it('goes silent on a batch nobody answers, as on one datagram', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, silenceTimeoutMs: 5 })
    const fatal: string[] = []
    dp.onFatal((code) => { fatal.push(code) })
    const { data, peers } = packDatagrams([datagram(), datagram()])
    dp.sendMany(data, peers, 2)
    await new Promise((resolve) => { setTimeout(resolve, 30) })
    expect(fatal).toEqual(['timeout'])
  })

  it('goes silent on the rest of a batch of which one was answered', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, silenceTimeoutMs: 5 })
    const fatal: string[] = []
    dp.onFatal((code) => { fatal.push(code) })
    const { data, peers } = packDatagrams([datagram(), datagram()])
    dp.sendMany(data, peers, 2)
    port.emit({ kind: 'send-ack', handleId: 'h1', datagramsAccepted: 1 })
    await new Promise((resolve) => { setTimeout(resolve, 30) })
    expect(fatal).toEqual(['timeout'])
  })

  it('posts nothing once it is over, and gives the room back, so that no writer waits for ever', async () => {
    const port = fakePort()
    const dp = createDatagramPort({ handleId: 'h1', port, windowDatagrams: 8 })
    const settled: number[] = []
    dp.onSettled((count) => { settled.push(count) })
    port.emit({ kind: 'end', handleId: 'h1' })
    const { data, peers } = packDatagrams([datagram(), datagram()])
    dp.sendMany(data, peers, 2)
    await dp.send(datagram())
    expect(port.sent).toEqual([])
    expect(settled).toEqual([8, 2, 1])
  })
})
