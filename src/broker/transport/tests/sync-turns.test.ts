import { describe, expect, it, vi } from 'vitest'
import type { SyncTurn } from '../../../main/channels.js'
import { registerSyncFsIpc } from '../ipc.js'
import type { SyncFsPolicy } from '../sync-fs.js'
import { APP, frameFor } from './ipc.test-helpers.js'

/** The registered listener, called as Electron does; `runs` counts the calls that reached the disk. */
function channel (): { send: (sender: object, ticket?: unknown) => SyncTurn, runs: () => number, page: () => object } {
  const stat = vi.fn(() => ({ size: 1 }))
  let listener: ((event: never, payload: unknown, ticket: unknown) => void) | undefined
  registerSyncFsIpc({ on: (_channel, given) => { listener = given as never } }, { sync: { stat } } as unknown as SyncFsPolicy)
  const { senderFrame, sender } = frameFor(APP)
  return {
    send: (from, ticket) => {
      const event = { senderFrame, sender: from, returnValue: undefined as unknown }
      listener?.(event as never, { op: 'stat', args: ['a'] }, ticket)
      return event.returnValue as SyncTurn
    },
    runs: () => stat.mock.calls.length,
    page: () => ({ ...sender })
  }
}

describe('the synchronous channel takes one call of a page at a time', () => {
  it('runs every call of a page that waits for its answers, after telling it its first ticket', () => {
    const { send, runs, page } = channel()
    const from = page()
    const first = send(from)
    expect(first.answer).toBeUndefined()
    let { ticket } = first
    for (let at = 0; at < 1_000; at++) {
      const turn = send(from, ticket)
      expect(turn.answer).toMatchObject({ ok: true })
      ticket = turn.ticket
    }
    expect(runs()).toBe(1_000)
  })

  it('runs one of a flood that does not wait, whatever tickets it has seen', () => {
    const { send, runs, page } = channel()
    const from = page()
    const old = send(from).ticket
    const { ticket } = send(from, old)
    expect(runs()).toBe(1)
    const answers = Array.from({ length: 5_000 }, (_, at) => send(from, at % 2 === 0 ? ticket : old))
    expect(runs()).toBe(2)
    expect(answers.filter((turn) => turn.answer !== undefined).length).toBe(1)
  })

  it.each([
    ['a new document, after a reload or a crash, which has no ticket', () => undefined],
    ['a document that comes back with the ticket it had', (first: string) => first]
  ] as const)('tells %s the right one, and runs the call it makes again', (_name, shown) => {
    const { send, runs, page } = channel()
    const from = page()
    const first = send(from).ticket
    send(from, first)
    const told = send(from, shown(first))
    expect(told.answer).toBeUndefined()
    expect(runs()).toBe(1)
    expect(send(from, told.ticket).answer).toMatchObject({ ok: true })
    expect(runs()).toBe(2)
  })

  it('gives each page a ticket of its own', () => {
    const { send, runs, page } = channel()
    const [one, other] = [page(), page()]
    const { ticket } = send(one)
    expect(send(other, ticket).answer).toBeUndefined()
    expect(runs()).toBe(0)
    expect(send(one, ticket).answer).toMatchObject({ ok: true })
  })
})
