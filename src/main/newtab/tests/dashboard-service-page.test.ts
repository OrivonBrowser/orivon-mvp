// The session of a package's page: made ready as a chosen dashboard's is (so its page is attributed to its site) and once for each hash of the files, and it chooses nothing.
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createDashboardService } from '../dashboard-service.js'
import type { DashboardDeps } from '../dashboard-service.js'
import { builtinRow, installedRow } from './dashboard-fixtures.js'

const HASH = 'c'.repeat(64)
const PAGE = installedRow({ key: 'page:home', state: 'on', order: 0 })

function rig (rows: readonly IntegrationEntry[], prepare: DashboardDeps['prepare'], hash: string | null = HASH) {
  const log = vi.fn()
  const service = createDashboardService({
    integrations: { privateSession: false, entries: () => rows, grants: { get: () => hash === null ? undefined : { bundleHash: hash } } as never, onChange: () => () => {} },
    healthOf: () => ({ status: 'working' }),
    prepare,
    log
  })
  return { service, log }
}

describe('the session of a package\'s page', () => {
  it('is made ready once for a hash, serves the page of the row, and chooses nothing', async () => {
    const prepare = vi.fn(async () => {})
    const { service } = rig([builtinRow(), PAGE], prepare)
    const page = await service.pageOf(PAGE)
    expect(page).toMatchObject({ kind: 'integration', origin: PAGE.origin, url: 'https://dash.eth/home.html', bundleHash: HASH })
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(await service.pageOf(PAGE)).toEqual(page)
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(service.pick()).toEqual({ kind: 'builtin' })
    expect(service.notice()).toBeUndefined()
  })

  it('is nothing for a row with no accepted files or one that is not an installed dashboard, and for a session that cannot be made', async () => {
    const prepare = vi.fn(async () => {})
    expect(await rig([PAGE], prepare, null).service.pageOf(PAGE)).toBeUndefined()
    expect(await rig([builtinRow()], prepare).service.pageOf(builtinRow())).toBeUndefined()
    expect(await rig([PAGE], prepare).service.pageOf({ ...PAGE, type: 'crypto' })).toBeUndefined()
    expect(prepare).not.toHaveBeenCalled()
    const failing = rig([PAGE], async () => { throw new Error('no session') })
    expect(await failing.service.pageOf(PAGE)).toBeUndefined()
    expect(failing.log).toHaveBeenCalledTimes(1)
  })
})
