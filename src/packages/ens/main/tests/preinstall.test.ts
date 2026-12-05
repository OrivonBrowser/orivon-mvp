// The first start adds both integrations of the ENS package, and a refusal of the record page never refuses the resolver that every `.eth` name needs.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../../../main/diagnostics/problem-hook.js'
import type { InstallRunResult, InstallRunner } from '../../../../main/integrations/install-runner.js'
import { createRig } from '../../../../main/integrations/tests/install-rig.js'
import type { Rig } from '../../../../main/integrations/tests/install-rig.js'
import { createPreinstallRecord } from '../../../../main/preinstalled/record.js'
import { createPreinstaller } from '../../../../main/preinstalled/run.js'
import { listedFrom } from '../../../../main/preinstalled/tests/site-fixture.js'
import { ENS_DECLARATION, ENS_DECLARATION_ID } from '../../integration/declaration.js'
import { ENS_RECORDS_DECLARATION, ENS_RECORDS_ID } from '../../records/declaration.js'
import { ENS_PACKET } from '../index.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})

const ORIGIN = 'https://app.example.com'
const installed = (ids: readonly string[]): InstallRunResult => ({ outcome: 'installed', ids: ids.map((id) => `${ORIGIN}#${id}`), bundleHash: undefined })

async function preinstall (answer: (ids: readonly string[]) => InstallRunResult): Promise<{ readonly requests: Array<readonly string[]>, readonly outcome: string | undefined }> {
  setProblemNoter(() => 'note')
  const made = createRig({ site: { integrations: [ENS_DECLARATION, ENS_RECORDS_DECLARATION], files: {} } })
  rigs.push(made)
  const listed = await listedFrom(made, ENS_PACKET.ids, { optional: ENS_PACKET.optional ?? [] })
  const requests: Array<readonly string[]> = []
  const runner: InstallRunner = { install: async (request) => { requests.push(request.ids ?? []); return answer(request.ids ?? []) } }
  const record = createPreinstallRecord({ userData: undefined, log: () => {} })
  const [result] = await createPreinstaller({ record, privateSession: false, runnerFor: vi.fn(() => runner), log: () => {}, sites: [listed] }).run()
  return { requests, outcome: result?.outcome }
}

describe('the first start of the ENS package', () => {
  it('lists both integrations, the record page as the one it may do without', () => {
    expect(ENS_PACKET.ids).toEqual([ENS_DECLARATION_ID, ENS_RECORDS_ID])
    expect(ENS_PACKET.optional).toEqual([ENS_RECORDS_ID])
  })

  it('adds both in one install', async () => {
    expect(await preinstall(installed)).toEqual({ requests: [[ENS_DECLARATION_ID, ENS_RECORDS_ID]], outcome: 'installed' })
  })

  it('adds the resolver when the record page is refused, and tries the page no more', async () => {
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'sends-out', words: 'The record page cannot use your keys.' }] }
    expect(await preinstall((ids) => ids.includes(ENS_RECORDS_ID) ? refusal : installed(ids))).toEqual({ requests: [[ENS_DECLARATION_ID, ENS_RECORDS_ID], [ENS_DECLARATION_ID]], outcome: 'installed' })
  })
})
