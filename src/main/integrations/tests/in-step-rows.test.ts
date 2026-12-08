// Rows a package keeps in step with another row have no switch: the list says which row they follow, and the request that switches a row refuses them with words that name that row. The
// claim is the package's and reaches only the rows of the origin it names; core holds no row, package or protocol of its own here.
import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createInStepRows, inStepRefusal } from '../in-step-rows.js'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { PageList } from '../page-rows.js'
import { installed, nodeDeclaration, ORIGIN, OTHER_ORIGIN, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const CODE = 'ZETA_0_1'
const FOLLOWS = 'the first row of Somewhere'
const KEPT = nodeDeclaration('kept-reads', [CODE])
const FREE = nodeDeclaration('free-reads', [CODE])

const start = (): IntegrationsService => {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  for (const [declaration, origin] of [[KEPT, ORIGIN], [FREE, ORIGIN], [KEPT, OTHER_ORIGIN]] as const) expect(service.install(installed(declaration, CODE, origin)).ok).toBe(true)
  return service
}
const keepsDeclared = (declaration: string) => (entry: IntegrationEntry): boolean => entry.type === 'network-node' && entry.declaration?.id === declaration
const rowOf = (service: IntegrationsService, id: string, origin: string): IntegrationEntry => service.entries().find((entry) => entry.declaration?.id === id && entry.origin === origin)!
const ask = (service: IntegrationsService) => {
  const domain = integrationsDomain({ service, modules: [] })
  return async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
}

describe('the rows a package keeps in step with another row', () => {
  it('are named by their words while the claim stands, only on the rows of the origin it names, and by none once it is released', () => {
    const service = start()
    expect(service.inStep.wordsOf(rowOf(service, 'kept-reads', ORIGIN))).toBeUndefined()
    const release = service.inStep.keep({ origin: ORIGIN, keeps: keepsDeclared('kept-reads'), follows: FOLLOWS })
    expect(service.inStep.wordsOf(rowOf(service, 'kept-reads', ORIGIN))).toBe(FOLLOWS)
    expect(service.inStep.wordsOf(rowOf(service, 'free-reads', ORIGIN)), 'a row the claim does not name').toBeUndefined()
    expect(service.inStep.wordsOf(rowOf(service, 'kept-reads', OTHER_ORIGIN)), 'the same declaration from another origin is not the package\'s row').toBeUndefined()
    release()
    expect(service.inStep.wordsOf(rowOf(service, 'kept-reads', ORIGIN))).toBeUndefined()
  })

  it('never reach a row of another origin, whatever the claim says it keeps', () => {
    const rows = createInStepRows()
    const everything = rows.keep({ origin: ORIGIN, keeps: () => true, follows: FOLLOWS })
    const service = start()
    expect(service.entries().map((entry) => rows.wordsOf(entry) !== undefined)).toEqual(service.entries().map((entry) => entry.origin === ORIGIN))
    everything()
  })

  it('are listed with the words of the row they follow, and the other rows with none', async () => {
    const service = start()
    service.inStep.keep({ origin: ORIGIN, keeps: keepsDeclared('kept-reads'), follows: FOLLOWS })
    const list = await ask(service)({ type: 'list' }) as PageList
    const own = (id: string, origin: string): string | undefined => list.rows.find((row) => row.id === rowOf(service, id, origin).id)?.followsRow
    expect(own('kept-reads', ORIGIN)).toBe(FOLLOWS)
    expect(own('free-reads', ORIGIN)).toBeUndefined()
    expect(own('kept-reads', OTHER_ORIGIN)).toBeUndefined()
  })

  it('refuse a person\'s request to switch them, whichever way, with words that name the row they follow, and leave them as they were', async () => {
    const service = start()
    service.inStep.keep({ origin: ORIGIN, keeps: keepsDeclared('kept-reads'), follows: FOLLOWS })
    const row = rowOf(service, 'kept-reads', ORIGIN)
    for (const state of ['off', 'on', 'ask'] as const) {
      expect(await ask(service)({ type: 'setState', id: row.id, key: CODE, state })).toEqual({ ok: false, reason: 'in-step', detail: inStepRefusal(FOLLOWS) })
    }
    expect(inStepRefusal(FOLLOWS)).toContain(FOLLOWS)
    expect(rowOf(service, 'kept-reads', ORIGIN).state).toBe(row.state)
  })

  it('leave every other row to the person, and the package its own way in through the registry', async () => {
    const service = start()
    service.inStep.keep({ origin: ORIGIN, keeps: keepsDeclared('kept-reads'), follows: FOLLOWS })
    const free = rowOf(service, 'free-reads', ORIGIN)
    expect(await ask(service)({ type: 'setState', id: free.id, key: CODE, state: 'off' })).toEqual({ ok: true })
    expect(rowOf(service, 'free-reads', ORIGIN).state).toBe('off')
    const other = rowOf(service, 'kept-reads', OTHER_ORIGIN)
    expect(await ask(service)({ type: 'setState', id: other.id, key: CODE, state: 'off' })).toEqual({ ok: true })
    const kept = rowOf(service, 'kept-reads', ORIGIN)
    expect(service.change((rows) => setState(rows, { id: kept.id, key: CODE }, 'off')).ok, 'the package that keeps the row still switches it').toBe(true)
    expect(rowOf(service, 'kept-reads', ORIGIN).state).toBe('off')
  })

  it('are switched by the person again once the claim is released', async () => {
    const service = start()
    const release = service.inStep.keep({ origin: ORIGIN, keeps: keepsDeclared('kept-reads'), follows: FOLLOWS })
    const row = rowOf(service, 'kept-reads', ORIGIN)
    release()
    expect(await ask(service)({ type: 'setState', id: row.id, key: CODE, state: 'off' })).toEqual({ ok: true })
  })
})
