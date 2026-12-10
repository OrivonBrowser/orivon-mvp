import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startFixturePinningService } from '../../../../../test/apps/pinning-service/service.mjs'
import { memorySecrets, memoryStore } from '../../main/pinning/tests/pinning-rig.test-helpers.js'
import { createPinningConnection } from '../pinning-connection.js'
import { partOfPinningReport, reportingSetup } from '../pinning-report.js'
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
  return { reporting: reportingSetup(setup, post, () => 77), sent }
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
