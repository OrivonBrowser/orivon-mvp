// Closing many handles at once (../teardown.ts): dead to the app in the same turn, closed over many.
import { describe, expect, it } from 'vitest'
import { HandleTable } from '../handles.js'
import type { HandleKind } from '../handle-contracts.js'
import { FILES_PER_TURN } from '../teardown.js'
import { APP, FS_GRANT, TCP_GRANT, never, rejection, thrown } from './handles.test-helpers.js'

const FILES = FILES_PER_TURN * 3 + 1

interface Held { readonly t: HandleTable, readonly ids: string[], readonly closed: string[] }

/** `FILES` idle files of one origin, and what has been closed so far, in order. */
function holding (authorisedBy: { by: 'grant', grantId: string } | { by: 'userSelected', pickId: string } = { by: 'grant', grantId: FS_GRANT }): Held {
  const t = new HandleTable({ filePool: Number.POSITIVE_INFINITY })
  const closed: string[] = []
  const ids = Array.from({ length: FILES }, (_, at) => acquire(t, 'file', authorisedBy, () => { closed.push(`file ${String(at)}`) }))
  return { t, ids, closed }
}

function acquire (t: HandleTable, kind: HandleKind, authorisedBy: { by: 'grant', grantId: string } | { by: 'userSelected', pickId: string }, destroy: () => void): string {
  const entry = t.acquire({ origin: APP, kind, authorisedBy, destroy })
  entry.closed.catch(() => {})
  return entry.id
}

const turn = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

describe('closing more files than one turn takes', () => {
  it.each([
    ['a revoked grant', { by: 'grant', grantId: FS_GRANT }, async (t: HandleTable) => { await t.revoke(APP, FS_GRANT) }],
    ['a revoked pick', { by: 'userSelected', pickId: 'pick' }, async (t: HandleTable) => { await t.revokeUserSelected(APP, 'pick') }],
    ['a replaced grant that covers none of them', { by: 'grant', grantId: FS_GRANT }, async (t: HandleTable) => { await t.replaceGrant(APP, FS_GRANT, 'narrower', [], false) }]
  ] as const)('refuses every one at once and closes some in each turn, for %s', async (_name, authorisedBy, end) => {
    const { t, ids, closed } = holding(authorisedBy)
    await end(t)
    expect(closed.length).toBe(FILES_PER_TURN)
    for (const id of ids) expect(thrown(() => t.lookup(APP, id)).code).toBe('revoked')
    expect((await rejection(t.run(APP, { on: 'handle', handleId: ids.at(-1) as string }, async () => 'read'))).code).toBe('revoked')

    await turn()
    expect(closed.length).toBeGreaterThan(FILES_PER_TURN)
    expect(closed.length).toBeLessThan(FILES)
    await expect.poll(() => closed.length).toBe(FILES)
    expect(t.counts(APP).files).toBe(0)
  })

  it('an ended session waits for all of them, and no handle is taken meanwhile', async () => {
    const { t, ids, closed } = holding()
    const dropped = t.dropOrigin(APP)
    expect(closed.length).toBe(FILES_PER_TURN)
    expect(thrown(() => t.lookup(APP, ids.at(-1) as string)).code).toBe('revoked')
    expect(thrown(() => acquire(t, 'file', { by: 'grant', grantId: FS_GRANT }, () => {})).code).toBe('revoked')
    await dropped
    expect(closed.length).toBe(FILES)
    expect(t.originCount()).toBe(0)
  })

  it('closes sockets and files at work before it first gives up the thread, however many idle files came before them', async () => {
    const { t, ids, closed } = holding()
    acquire(t, 'tcpSocket', { by: 'grant', grantId: TCP_GRANT }, () => { closed.push('socket') })
    const reading = rejection(t.run(APP, { on: 'handle', handleId: ids.at(-1) as string }, never))
    const dropped = t.dropOrigin(APP)
    expect(closed.slice(0, 2).sort()).toEqual([`file ${String(FILES - 1)}`, 'socket'])
    expect((await reading).code).toBe('revoked')
    await dropped
  })
})
