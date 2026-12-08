import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { installed, seeded } from '../../../integrations/tests/fixtures.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import { servingIntegrationOf } from '../claimed-page.js'
import { DocumentLoads } from '../document-loads.js'
import type { LoadingTab } from '../document-loads.js'
import { protocolProviderOf, claimSchemesFrom } from '../scheme-claims.js'
import { createProtocolCap, protocolRowsOf } from '../protocol-trust.js'
import { provenanceOfDocument } from '../protocol-evidence.js'

// A tab keeps the document a row's version served after the row is updated to another version. What reads the row's handle meets that: the old
// handle must name nothing once its version is replaced, so what the old bytes show is never what a judgement of the new files gives.
const PRINCIPAL = 'integration:https://mynet.example#mynet'
const PAGE = 'https://hello.mynet.orivon'
const V1 = `sha256:${'a'.repeat(64)}`
const V2 = `sha256:${'b'.repeat(64)}`
const protocol = { type: 'protocol', id: 'mynet', name: 'MYNET', schemes: ['mynet'] } as unknown as Integration

type Page = LoadingTab & EventEmitter & { readonly session: object }
const SESSION = {}
const newTab = (): Page => Object.assign(new EventEmitter(), { session: SESSION }) as Page

function registry () {
  let pinned = V1
  const told = new Set<() => void>()
  const toldOfGrants = new Set<(principal: string) => void>()
  const entries = [...seeded(installed(protocol, 'mynet'))].map((entry) => ({ ...entry, principal: PRINCIPAL }) as IntegrationEntry)
  const grantOf = (principal: string): IntegrationGrant | undefined => principal === PRINCIPAL
    ? ({ principal, declarationId: 'mynet', declarationHash: 'c'.repeat(64), bundleHash: pinned, type: 'protocol' } as unknown as IntegrationGrant)
    : undefined
  const source = {
    entries: () => entries,
    revocationOf: () => undefined,
    onChange: (listener: () => void) => { told.add(listener); return () => { told.delete(listener) } },
    grants: { get: grantOf, onChange: (listener: (principal: string) => void) => { toldOfGrants.add(listener); return () => { toldOfGrants.delete(listener) } } }
  }
  claimSchemesFrom([source])
  return {
    source,
    grantOf,
    handle: (): string => BUILTIN_ADDRESSES.claimedSchemes()[0]?.by.row as string,
    /** A silent update: the files the grant pins move, the row and its declaration stay. */
    update: () => { pinned = V2; for (const listener of [...toldOfGrants]) listener(PRINCIPAL) }
  }
}

/** Providers that judged the files of version 2 Web3 and nothing of version 1. */
const judgedV2 = {
  integrationFor: async () => ({}) as never,
  integrationKnown: (identity: IntegrationIdentity) => integrationIdOf(identity)?.startsWith(`integration:${'b'.repeat(64)}`) === true ? { level: 4, by: 'Attila' } as never : undefined,
  integrationPending: () => false
}

afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

describe('a row updated to other files while a tab shows what its older version served', () => {
  it('leaves the document the handle of the version that served it, which no claim names after the update', () => {
    const rig = registry()
    const before = rig.handle()
    const loads = new DocumentLoads<Page>((tab) => tab.session, servingIntegrationOf)
    const tab = newTab()
    loads.received(tab, `${PAGE}/`, 'unchecked-https')
    tab.emit('did-navigate', {}, `${PAGE}/`)
    rig.update()
    expect(rig.handle()).not.toBe(before)
    expect(loads.shown(tab)?.servedBy?.row).toBe(before)
    expect(protocolProviderOf([rig.source], before, 'mynet')).toBeUndefined()
    expect(protocolRowsOf([rig.source], rig.grantOf)(before)).toBeUndefined()
  })

  it('does not lend a page the older version served the level of the files that replaced them', () => {
    const rig = registry()
    const before = rig.handle()
    const cap = createProtocolCap(protocolRowsOf([rig.source], rig.grantOf), judgedV2)
    expect(cap.bindsAt(PAGE, before), 'version 1 is unjudged').toBe(true)
    rig.update()
    expect(cap.bindsAt(PAGE, rig.handle()), 'a page the new files serve is judged Web3 and capped by nothing').toBe(false)
    expect(cap.bindsAt(PAGE, before), 'the page the old files served keeps no judgement of the new files').toBe(true)
    expect(cap.bindsAt(PAGE), 'a page loaded now is the new files\'').toBe(false)
  })

  it('reads the site info of that document as the older version\'s, with none of the identity the new mount reads', () => {
    const rig = registry()
    const before = rig.handle()
    const serving = servingIntegrationOf(`${PAGE}/`)
    rig.update()
    const after = rig.handle()
    const mount = { host: 'hello.mynet.orivon', resolver: after, source: { id: after, name: 'MYNET' }, root: { identity: 'mynet:new' }, ddoc: { status: 'unchecked', refusals: [] }, servedFrom: { source: after, checks: 'unchecked' } } as unknown as SiteProvenance
    const read = provenanceOfDocument(mount, serving)
    expect(serving?.row).toBe(before)
    expect(serving?.name).toMatch(/^MYNET from /)
    expect(read.source).toEqual({ id: before, name: serving?.name })
    expect(read.root).toBeUndefined()
  })
})
