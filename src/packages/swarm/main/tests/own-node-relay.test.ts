import { describe, expect, it } from 'vitest'
import { createOwnNodeCounts } from '../../integration/own-node-counts.js'
import { REQUEST_VALUE, countsReportOf, reportOfView, verdictsReportOf } from '../../integration/own-node-wire.js'
import { NO_ANSWER_WORDS, createOwnNodeRelay } from '../own-node-relay.js'
import type { OwnNodeView } from '../../publisher/own-node/view.js'

const VIEW: OwnNodeView = { chosen: 'builtin', named: true, url: 'http://127.0.0.1:1633', shown: 'http://127.0.0.1:1633', road: 'local', tokenKept: true, tokenLasts: true, checking: false, words: 'Your node answered as a Swarm node.' }

describe('the browser\'s side of the requests about the node the person named', () => {
  it('lends the page a request while one waits and takes the page\'s answer, with the view it reported', async () => {
    const relay = createOwnNodeRelay(1000)
    relay.take(reportOfView(VIEW))
    expect(relay.lent()).toEqual({})
    const asking = relay.check({ url: 'http://127.0.0.1:1633', token: 'tok-abc' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const lent = JSON.parse(relay.lent()[REQUEST_VALUE] ?? '{}') as { id: string, type: string, token: string }
    expect(lent).toMatchObject({ type: 'check', token: 'tok-abc' })
    relay.take(reportOfView({ ...VIEW, words: 'kept' }, { id: lent.id, reply: { ok: true, words: 'kept', view: VIEW } }))
    expect(await asking).toMatchObject({ ok: true, words: 'kept', view: { words: 'kept' } })
    // The token is lent no longer once the answer is in.
    expect(relay.lent()).toEqual({})
  })

  it('ignores an answer to a request that is not the one waiting, and ends a wait the page does not answer, taking the token out', async () => {
    const relay = createOwnNodeRelay(20)
    relay.take(reportOfView(VIEW))
    const asking = relay.check({ url: 'http://127.0.0.1:1633', token: 'tok-abc' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    relay.take(reportOfView(VIEW, { id: 'another', reply: { ok: true, words: 'x', view: VIEW } }))
    expect(await asking).toMatchObject({ ok: false, words: NO_ANSWER_WORDS })
    expect(relay.lent()).toEqual({})
  })

  it('has no view, and answers nothing, before the page has reported', async () => {
    const relay = createOwnNodeRelay(10)
    expect(relay.view()).toBeUndefined()
    expect(await relay.forget()).toBeUndefined()
  })

  it('reads no report that carries no view', () => {
    const relay = createOwnNodeRelay(10)
    relay.take({ uploads: 0 })
    expect(relay.view()).toBeUndefined()
  })

  it('keeps what the page counted, without a view, and the newest counts only', () => {
    const relay = createOwnNodeRelay(10)
    expect(relay.counts()).toBeUndefined()
    const counts = createOwnNodeCounts()
    counts.checked('ok')
    relay.take(countsReportOf(counts.reading()))
    expect(relay.counts()).toMatchObject({ lastCheck: 'ok', checks: { ok: 1 } })
    counts.uploaded('done', 'own')
    relay.take(countsReportOf(counts.reading()))
    expect(relay.counts()).toMatchObject({ uploads: { done: 1 }, ownUploads: { done: 1 } })
    // The verdicts come in a report of their own, and neither report takes back what the other carries.
    counts.verdicted('exclude')
    relay.take(verdictsReportOf(counts.reading()))
    expect(relay.counts()).toMatchObject({ lastCheck: 'ok', uploads: { done: 1 }, verdicts: { exclude: 1 } })
    counts.checked('token')
    relay.take(countsReportOf(counts.reading()))
    expect(relay.counts()).toMatchObject({ lastCheck: 'token', verdicts: { exclude: 1 } })
    expect(relay.view()).toBeUndefined()
  })

  it('tells where a node on this computer or a home network is as soon as the page reports it, and that there is none when the page no longer holds one', () => {
    const places: unknown[] = []
    const relay = createOwnNodeRelay(10, (place) => { places.push(place) })
    relay.take(reportOfView(VIEW))
    relay.take(reportOfView({ ...VIEW, url: 'https://bee.example.org', shown: 'https://bee.example.org', road: 'route' }))
    relay.take(reportOfView({ ...VIEW, url: 'http://192.168.1.20', shown: 'http://192.168.1.20', road: 'local' }))
    relay.take(reportOfView({ ...VIEW, named: false, url: undefined, shown: undefined, road: undefined }))
    expect(places).toEqual([{ host: '127.0.0.1', port: 1633 }, undefined, { host: '192.168.1.20', port: 80 }, undefined])
  })
})
