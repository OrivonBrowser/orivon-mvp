import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { setAsideKept } from '../../integrations/kept-set-aside.js'
import { ORIGIN, profile } from '../../integrations/tests/support.js'
import { deleteSiteData, keptRecordsStep } from '../delete-site-data.js'

// What a Delete tells the person when the set-aside of the records this version cannot read, which they left ticked, did not finish.
const quiet = (): void => {}

describe('the step that sets aside the records this version cannot read', () => {
  it('says the rows were set aside and the records were not, when only the records could not be written', async () => {
    const step = keptRecordsStep(true, async () => ({ ok: false, reason: 'half-set-aside', detail: 'installed.set-aside-5.json' }))

    const report = await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)

    expect(report).toMatchObject({ ok: false, failed: [] })
    const [words] = report.ok ? [] : report.later ?? []
    expect(words).toContain('set aside the rows')
    expect(words).toContain('could not set aside the records')
    expect(words).toContain('Integrations, Health')
    expect(words).not.toContain('half-set-aside')
  })

  it('says which file of the registry cannot be used and the way out, for a set-aside the file refused', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[{"origin":"${ORIGIN}","type":"teleport"}]}`)
    writeFileSync(join(userData, 'integrations', 'installed.json'), `{"version":1,"entries":[{"id":"${ORIGIN}#lib","origin":"${ORIGIN}","type":"teleport"}]}`)
    writeFileSync(join(userData, 'integrations', 'builtins.json'), '{"version":9,"choices":[]}')
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    const deps = { integrations: () => service, forgetGrants: quiet, forgetHeld: async () => {}, dropAccountUse: quiet, forgetChoice: quiet, principalsOf: () => [] }
    const step = keptRecordsStep(true, async (origin) => await setAsideKept(deps, origin, { release: false }))

    const report = await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)

    expect(report).toMatchObject({ ok: false, failed: [] })
    const [words] = report.ok ? [] : report.later ?? []
    expect(words).toContain('Nothing was set aside')
    expect(words).toContain('integrations/builtins.json')
    expect(words).toContain('Integrations, Health says how')
  })

  it('names the step for any other refusal, as before', async () => {
    const step = keptRecordsStep(true, async () => ({ ok: false, reason: 'not-saved', detail: 'the disk refused' }))

    expect(await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)).toEqual({ ok: false, failed: [step.name] })
  })
})
