import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { deleteSiteData } from '../delete-site-data.js'
import type { IntegrationRemoval } from '../delete-site-data.js'
import { CONNECTIONS_OWED_DELETE_WORDS, integrationSteps } from '../integration-steps.js'
import type { OwedPrincipals } from '../integration-steps.js'

// What a Delete does with the notes a removal leaves in its result: the files folder that could not be deleted, and the wallet connections whose forget the removal
// wrote down itself. A site added two integrations and the person ticked both; each removal answers as the test says.
const SITE = 'https://site.example'
const SCORE = `${SITE}#score`
const FEED = `${SITE}#feed`
const principalOf = (id: string): string => `integration:${id}`

const row = (id: string): IntegrationEntry =>
  ({ id, principal: principalOf(id), origin: SITE, name: id, type: 'catalogue', key: 'catalogue', builtIn: false, state: 'on', declaration: undefined, widget: undefined }) as unknown as IntegrationEntry

type Gone = Omit<Extract<IntegrationRemoval, { ok: true }>, 'ok'>

/** The Deletes of one run over a wallet that forgets what it is asked, the ticked integrations being taken away and each answering with `results[id]`. */
function deletes (chosen: readonly string[], results: Readonly<Record<string, Gone>>, owed: OwedPrincipals = new Map()) {
  const installed = [row(SCORE), row(FEED)]
  const connections = { forget: vi.fn(), forgetPrincipals: vi.fn(), list: () => [] }
  const steps = integrationSteps({
    lastingAddresses: { chosen: false, blocked: () => false, principalsOf: () => [], forget: async () => 'gone', kept: () => {} },
    chosen,
    integrations: () => ({ entries: () => installed, privateSession: false, namedUnreadPrincipalsOf: () => ({ principals: [], unnamed: false }), holdsUnreadable: () => false }),
    principalsKeepingFor: () => [],
    forgetCodeFiles: async () => {},
    connections: () => connections,
    owed,
    setAsideChosen: false,
    setAside: async () => ({ ok: true }),
    choicePrincipals: () => [],
    permissionsFailed: new Set(),
    broker: () => undefined,
    spared: () => {},
    remove: async (id) => { installed.splice(0, installed.length, ...installed.filter((entry) => entry.id !== id)); return { ok: true, ...results[id] } },
    releaseIfLast: async () => 'stays',
    holdsFiles: async () => false
  })
  const run = async () => await deleteSiteData({ refusals: [], steps: [steps.integrations, steps.removedConnections, steps.removedFiles, steps.removedFolders] }, SITE)
  return { run, connections, installed, owed }
}

const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})

describe('what a Delete says of the files folder a removed integration left', () => {
  it('names its own step when the folder could not be deleted, though the integration is gone, beside what the node kept', async () => {
    const error = quiet()
    const { run, installed } = deletes([SCORE, FEED], { [SCORE]: { folderRemains: true }, [FEED]: { keptFilesRemain: true } })
    expect(await run()).toEqual({ ok: false, failed: [], later: [expect.stringContaining('deleting again does not retry them'), expect.stringContaining('files folder of an integration this Delete removed could not be deleted')] })
    expect(error.mock.calls.flat().join('\n')).toContain('files folders of the integrations removed')
    error.mockRestore()
    expect(installed).toEqual([])
  })

  it('says it once: a second Delete of the site finds nothing left to say', async () => {
    const error = quiet()
    const { run } = deletes([SCORE], { [SCORE]: { folderRemains: true } })
    expect(await run()).toMatchObject({ ok: false })
    expect(await run()).toEqual({ ok: true, failed: [] })
    error.mockRestore()
  })

  it('says nothing of the folder when the removal deleted it', async () => {
    const { run } = deletes([SCORE], {})
    expect(await run()).toEqual({ ok: true, failed: [] })
  })
})

describe('what a Delete forgets in the wallet for an integration whose removal already did', () => {
  it('tells the person the forget is written down, and asks the wallet nothing again for the integration whose removal wrote it', async () => {
    const { run, connections, owed } = deletes([SCORE], { [SCORE]: { walletOwed: true } })
    expect(await run()).toEqual({ ok: false, failed: [], later: [CONNECTIONS_OWED_DELETE_WORDS] })
    expect(connections.forgetPrincipals).not.toHaveBeenCalled()
    expect(owed.get(SITE)).toBeUndefined()
  })

  it('still forgets the connections of another integration it removed, and says the words once', async () => {
    const { run, connections } = deletes([SCORE, FEED], { [SCORE]: { walletOwed: true } })
    expect(await run()).toEqual({ ok: false, failed: [], later: [CONNECTIONS_OWED_DELETE_WORDS] })
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(FEED)])
  })

  it('forgets once more, harmlessly, for an integration whose removal forgot: the wallet has nothing left of it', async () => {
    const { run, connections } = deletes([SCORE], {})
    expect(await run()).toEqual({ ok: true, failed: [] })
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(SCORE)])
  })
})
