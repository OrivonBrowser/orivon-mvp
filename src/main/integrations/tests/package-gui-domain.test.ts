import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { PanelRect } from '../../integration-host/panel-rect.js'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import type { OfferedCandidate } from '../catalogue-service.js'
import type { InstallFromReply } from '../install-entry-points.js'
import { packageGuiDomain } from '../package-gui-domain.js'
import type { PackageGuiDomainDeps } from '../package-gui-domain.js'
import type { PackageCandidate } from '../package-commands.js'
import type { Request } from '../request-fields.js'

const contents = { id: 7 } as unknown as WebContents
const caller = { page: 'package-gui', contents } as Parameters<ReturnType<typeof packageGuiDomain>['handle']>[1]
const RECT = { x: 0, y: 64, width: 800, height: 500 }

function candidate (address: string, name = 'Desk'): OfferedCandidate {
  const provides = { codes: [], recordTypes: [], namespaces: [], types: [] }
  return { entry: { address, name, summary: `${name} says`, provides, package: 'com.example.desk' }, catalogue: { id: 'builtin:cat', name: 'Explore' }, catalogueIndex: 0, position: 0 }
}

function domainWith (extra: Partial<PackageGuiDomainDeps> = {}) {
  const deps = {
    packages: { handle: vi.fn(async (_request: Request) => ({ ok: true as const, state: 'missing' as const, candidates: [] as readonly PackageCandidate[] })) },
    candidatesFor: vi.fn(async (_name: string) => [candidate('desk.eth'), candidate(`ipfs://bafy${'a'.repeat(50)}`, 'By content')]),
    installFrom: vi.fn(async (_address: string, _caller: InternalCaller): Promise<InstallFromReply> => ({ ok: true })),
    nameHeldBy: vi.fn((_origin: string): string | undefined => undefined),
    gui: () => undefined,
    ...extra
  } satisfies PackageGuiDomainDeps
  return { deps, domain: packageGuiDomain(deps) }
}

describe('the packageGui domain', () => {
  it('is the package page\'s alone', () => {
    expect(domainWith().domain.pages).toEqual(['package-gui'])
  })

  it('asks main what a name stands for', async () => {
    const { deps, domain } = domainWith()
    expect(await domain.handle({ type: 'find', name: 'com.example.desk' }, caller)).toEqual({ ok: true, state: 'missing', candidates: [] })
    expect(deps.packages.handle).toHaveBeenCalledWith({ type: 'findPackage', name: 'com.example.desk' })
  })

  it('answers nothing to a command it does not know, or to one that is not an object', async () => {
    const { domain } = domainWith()
    for (const command of [undefined, null, 4, 'find', { type: 'remove' }, {}]) expect(await domain.handle(command, caller), JSON.stringify(command)).toBeUndefined()
  })

  it('opens the install question of an entry a catalogue offers for that name, and nothing else', async () => {
    const { deps, domain } = domainWith()
    expect(await domain.handle({ type: 'install', name: 'com.example.desk', address: 'desk.eth' }, caller)).toEqual({ ok: true })
    expect(deps.candidatesFor).toHaveBeenCalledWith('com.example.desk')
    expect(deps.installFrom).toHaveBeenCalledExactlyOnceWith('https://desk.eth/', caller)
  })

  it('refuses an address no catalogue offered for the name, a content address that cannot be added, and what is not text', async () => {
    const { deps, domain } = domainWith()
    for (const address of ['evil.eth', 'https://evil.example/', `ipfs://bafy${'a'.repeat(50)}`, '', 5, undefined, 'x'.repeat(3000)]) {
      expect(await domain.handle({ type: 'install', name: 'com.example.desk', address }, caller), String(address)).toEqual({ ok: false, reason: 'invalid-request' })
    }
    expect(await domain.handle({ type: 'install', name: 5, address: 'desk.eth' }, caller)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(deps.installFrom).not.toHaveBeenCalled()
  })

  it('says the name the site is held under after the question, which is the manifest\'s and may not be the one asked for', async () => {
    const held = vi.fn((_origin: string) => 'com.example.other')
    const { deps, domain } = domainWith({ nameHeldBy: held })
    expect(await domain.handle({ type: 'install', name: 'com.example.desk', address: 'desk.eth' }, caller)).toEqual({ ok: true, installed: 'com.example.other' })
    expect(deps.nameHeldBy).toHaveBeenCalledWith('https://desk.eth')
  })

  it('hands the install question\'s refusal back as it is', async () => {
    const refusal: InstallFromReply = { ok: false, reason: 'private-session', detail: 'Not in a private window.' }
    const { domain } = domainWith({ installFrom: vi.fn(async (_address: string, _caller: InternalCaller) => refusal) })
    expect(await domain.handle({ type: 'install', name: 'com.example.desk', address: 'desk.eth' }, caller)).toEqual(refusal)
  })

  it('draws the page at the place the tab reported, for the tab that asked', async () => {
    const place = vi.fn(async (_owner: WebContents, _rect: PanelRect) => ({ ok: true as const, view: 7 }))
    const hide = vi.fn()
    const { domain } = domainWith({ gui: () => ({ place, hide }) })
    expect(await domain.handle({ type: 'place', rect: RECT }, caller)).toEqual({ ok: true, view: 7 })
    expect(place).toHaveBeenCalledExactlyOnceWith(contents, RECT)
    expect(await domain.handle({ type: 'hide' }, caller)).toEqual({ ok: true })
    expect(hide).toHaveBeenCalledExactlyOnceWith(contents)
  })

  it('draws nothing for a place that is not four numbers, or while the hosts are not there', async () => {
    const place = vi.fn(async (_owner: WebContents, _rect: PanelRect) => ({ ok: true as const, view: 7 }))
    const { domain } = domainWith({ gui: () => ({ place, hide: vi.fn() }) })
    expect(await domain.handle({ type: 'place', rect: { x: 0, y: 0, width: 'wide', height: 5 } }, caller)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(place).not.toHaveBeenCalled()
    expect(await domainWith().domain.handle({ type: 'place', rect: RECT }, caller)).toEqual({ ok: false, reason: 'unavailable' })
    expect(await domainWith().domain.handle({ type: 'hide' }, caller)).toEqual({ ok: true })
  })
})
