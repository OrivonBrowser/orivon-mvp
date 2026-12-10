import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startFixturePinningService } from '../../../../../test/apps/pinning-service/service.mjs'
import { memorySecrets, memoryStore } from '../../main/pinning/tests/pinning-rig.test-helpers.js'
import { createPinningConnection } from '../pinning-connection.js'
import { partOfPinningReport, reportAround, reportingSetup } from '../pinning-report.js'
import { createPinningSetup } from '../pinning-setup.js'

type Service = Awaited<ReturnType<typeof startFixturePinningService>>
let service: Service
beforeEach(async () => { service = await startFixturePinningService() })
afterEach(async () => { await service.close() })

function world (deliver = true) {
  const connection = createPinningConnection({ secrets: memorySecrets(), store: memoryStore() })
  const setup = createPinningSetup({ connection, fetchFor: () => fetch })
  const sent: Array<Record<string, string | number>> = []
  const post = async (_url: string, init: RequestInit): Promise<void> => {
    if (!deliver) throw new Error('the browser did not take it')
    sent.push((JSON.parse(String(init.body)) as { report: Record<string, string | number> }).report)
  }
  return { reporting: reportingSetup(setup, post, () => 77), sent, setup }
}

describe('what the pinning page tells the browser of its setup calls', () => {
  it('says whether a service is set once it knows, and says it again only when that changed', async () => {
    const { reporting, sent } = world()
    await reporting.start()
    await reporting.view()
    expect(sent.map((report) => partOfPinningReport(report)?.set)).toEqual([false])
    await reporting.connect({ url: service.url, gateway: '', token: service.token })
    expect(partOfPinningReport(sent.at(-1) ?? {})).toEqual({ set: true, counts: { kept: 1 }, page: 77 })
  })

  it('counts each connect and forget by its outcome word, and names no address, token or reason', async () => {
    const { reporting, sent } = world()
    await reporting.connect({ url: 'nope', gateway: '', token: service.token })
    await reporting.connect({ url: service.url, gateway: '', token: 'x'.repeat(64) })
    await reporting.connect({ url: service.url, gateway: '', token: service.token })
    await reporting.forget()
    const last = sent.at(-1) ?? {}
    expect(partOfPinningReport(last)?.counts).toMatchObject({ 'bad-address': 1, kept: 1, forgotten: 1 })
    for (const report of sent) expect(JSON.stringify(report)).not.toContain(service.token)
    expect(JSON.stringify(sent)).not.toMatch(/127\.0\.0\.1|localhost|https?:/)
  })

  it('fails no call for a report the browser did not take', async () => {
    const { reporting } = world(false)
    await reporting.start()
    expect((await reporting.connect({ url: service.url, gateway: '', token: service.token })).ok).toBe(true)
    expect((await reporting.forget()).ok).toBe(true)
  })
})

describe('what the pinning page says once the carry of an earlier connection has ended', () => {
  it('says a service is set when the carry brought a connection in after the page said none', async () => {
    const { reporting, sent, setup } = world()
    let end: () => void = () => {}
    const carried = new Promise<void>((resolve) => { end = resolve })
    const done = reportAround(reporting, carried)
    for (let wait = 0; wait < 200 && sent.length === 0; wait++) await new Promise<void>((resolve) => { setTimeout(resolve, 10) })
    expect(sent.map((report) => partOfPinningReport(report)?.set), 'the start said none while the carry was still asking').toEqual([false])
    // The carry writes the connection beside the report: it is no call of the reporting setup, as the vault's value is taken in by the carry and not by a person.
    expect((await setup.connect({ url: service.url, gateway: '', token: service.token })).ok).toBe(true)
    end()
    await done
    expect(sent.map((report) => partOfPinningReport(report)?.set)).toEqual([false, true])
  })

  it('says it once when the carry brought nothing, and also when the carry failed', async () => {
    const quiet = world()
    await reportAround(quiet.reporting, Promise.resolve())
    expect(quiet.sent.map((report) => partOfPinningReport(report)?.set)).toEqual([false])
    const failed = world()
    await reportAround(failed.reporting, Promise.reject(new Error('the vault could not be read')))
    expect(failed.sent.map((report) => partOfPinningReport(report)?.set)).toEqual([false])
  })
})
