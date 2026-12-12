// A removal tells the packages' main sides that it ended the integration's principal: once, when the row is unlisted and the grants are gone, never awaited, and
// never when the principal did not end. The removal of a package's earlier version tells its principals; one a Delete makes tells nothing here, since a Delete tells the packages itself.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { addWidget } from '../../../integrations/registry-edit.js'
import { createIntegrationInstall } from '../integration-install.js'
import { removeIntegration } from '../remove-integration.js'
import type { RemoveDeps } from '../remove-integration.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { builtIn } from './support.js'
import { OTHER, STORE, heldVersion, pageOf, rootOf, site } from './page-install-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const SEARCH = `${ORIGIN}#search`
const SCORE = `${ORIGIN}#score`
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const rowsOf = (made: Rig): string[] => made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)

async function installed (privateSession = false): Promise<Rig> {
  const made = createRig({ privateSession, site: { integrations: [searchDeclaration(), scoreDeclaration()] } })
  rigs.push(made)
  if (!privateSession) expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
  return made
}

const depsOf = (made: Rig, over: Partial<RemoveDeps> = {}): RemoveDeps => ({
  integrations: made.integrations,
  bundles: made.bundles,
  registry: made.registry,
  use: made.use,
  broker: made.broker,
  endHost: async () => {},
  refuseStarts: () => {},
  allowStarts: () => {},
  forgetKept: async () => {},
  forgetFiles: async () => {},
  forgetWallet: () => 'forgotten',
  ...over
})

describe('what a removal tells the packages', () => {
  it('tells the principal it ended once, after its row is unlisted and its grants are gone, and no other of the site', async () => {
    const made = await installed()
    const seen: Array<{ rows: string[], held: number }> = []
    const tellEnded = vi.fn((principal: string) => { seen.push({ rows: rowsOf(made), held: made.ledger.granted(principal).length }) })
    expect(await removeIntegration(depsOf(made, { tellEnded }), SEARCH)).toMatchObject({ ok: true })
    expect(tellEnded).toHaveBeenCalledExactlyOnceWith(principalOf('search'))
    expect(seen).toEqual([{ rows: [SCORE], held: 0 }])
  })

  it('tells nothing for the integration that stays, and tells the other one when it goes', async () => {
    const made = await installed()
    const tellEnded = vi.fn()
    await removeIntegration(depsOf(made, { tellEnded }), SEARCH)
    expect(tellEnded).not.toHaveBeenCalledWith(principalOf('score'))
    expect(tellEnded).not.toHaveBeenCalledWith(ORIGIN)
    await removeIntegration(depsOf(made, { tellEnded }), SCORE)
    expect(tellEnded.mock.calls).toEqual([[principalOf('search')], [principalOf('score')]])
  })

  it('still tells it once when what its code kept or its files folder could not be let go of: the principal ended all the same', async () => {
    const made = await installed()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const tellEnded = vi.fn()
    const forgetKept = async (): Promise<void> => { throw new Error('busy') }
    const forgetFiles = async (): Promise<void> => { throw new Error('busy') }
    expect(await removeIntegration(depsOf(made, { tellEnded, forgetKept, forgetFiles }), SEARCH)).toMatchObject({ ok: true, keptFilesRemain: true, folderRemains: true })
    expect(tellEnded).toHaveBeenCalledExactlyOnceWith(principalOf('search'))
  })

  it('is not stopped, delayed or changed by a door that throws, or one that never answers', async () => {
    const made = await installed()
    const throwing = vi.fn(() => { throw new Error('a package failed') })
    expect(await removeIntegration(depsOf(made, { tellEnded: throwing }), SEARCH)).toEqual({ ok: true, bundleReleased: false })
    expect(throwing).toHaveBeenCalledTimes(1)
    expect(rowsOf(made)).toEqual([SCORE])
    const silent = vi.fn(() => new Promise<void>(() => {}) as unknown as void)
    expect(await removeIntegration(depsOf(made, { tellEnded: silent }), SCORE)).toEqual({ ok: true, bundleReleased: true })
    expect(silent).toHaveBeenCalledTimes(1)
    expect(rowsOf(made)).toEqual([])
  })

  describe('tells nothing it did not end', () => {
    it('when the host does not stop', async () => {
      const made = await installed()
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const tellEnded = vi.fn()
      const endHost = async (): Promise<void> => { throw new Error('still running') }
      expect(await removeIntegration(depsOf(made, { tellEnded, endHost }), SEARCH)).toEqual({ ok: false, reason: 'host-running' })
      expect(tellEnded).not.toHaveBeenCalled()
    })

    it('when the grants cannot be forgotten, and the retry that succeeds tells once', async () => {
      const made = await installed()
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const tellEnded = vi.fn()
      let refusing = true
      const broker = { forgetOrigin: async (principal: string) => { if (refusing) throw new Error('EACCES'); await made.broker.forgetOrigin(principal) } }
      expect(await removeIntegration(depsOf(made, { tellEnded, broker }), SEARCH)).toEqual({ ok: false, reason: 'not-saved' })
      expect(tellEnded).not.toHaveBeenCalled()
      refusing = false
      expect(await removeIntegration(depsOf(made, { tellEnded, broker }), SEARCH)).toMatchObject({ ok: true })
      expect(tellEnded).toHaveBeenCalledExactlyOnceWith(principalOf('search'))
    })

    it('when the row cannot be unlisted, though the grants are already forgotten', async () => {
      const made = await installed()
      const tellEnded = vi.fn()
      vi.spyOn(made.integrations, 'uninstall').mockReturnValue({ ok: false, reason: 'not-saved' })
      expect(await removeIntegration(depsOf(made, { tellEnded }), SEARCH)).toEqual({ ok: false, reason: 'not-saved' })
      expect(tellEnded).not.toHaveBeenCalled()
      expect(rowsOf(made)).toContain(SEARCH)
    })

    it('for an id the registry does not hold, a built-in, a widget (which has no principal of its own) and in a private window', async () => {
      const made = await installed()
      const tellEnded = vi.fn()
      expect(await removeIntegration(depsOf(made, { tellEnded }), `${ORIGIN}#nothing`)).toEqual({ ok: false, reason: 'unknown' })
      made.integrations.seedBuiltIns([builtIn('helios', 'web3-score', 'web3-score')])
      expect(await removeIntegration(depsOf(made, { tellEnded }), 'builtin:helios')).toEqual({ ok: false, reason: 'built-in' })
      expect(made.integrations.change((rows) => addWidget(rows, { origin: ORIGIN, widget: { id: 'weather', name: 'Weather', entry: 'weather.html' }, installedAt: 5 })).ok).toBe(true)
      expect(await removeIntegration(depsOf(made, { tellEnded }), `${ORIGIN}#widget:weather`)).toMatchObject({ ok: true })
      const inPrivate = await installed(true)
      expect(await removeIntegration(depsOf(inPrivate, { tellEnded }), SEARCH)).toEqual({ ok: false, reason: 'private-session' })
      expect(tellEnded).not.toHaveBeenCalled()
    })
  })
})

describe('what the install service tells the packages of a removal', () => {
  const serviceOf = (made: Rig, tellEnded: RemoveDeps['tellEnded']) =>
    createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, ...(tellEnded === undefined ? {} : { tellEnded }) })

  it('tells the principal of an integration removed on its own, once', async () => {
    const made = await installed()
    const tellEnded = vi.fn()
    expect(await serviceOf(made, tellEnded).remove(SEARCH)).toMatchObject({ ok: true })
    expect(tellEnded).toHaveBeenCalledExactlyOnceWith(principalOf('search'))
  })

  it('tells nothing of a removal a Delete makes, which tells the packages itself with the principals of the whole site', async () => {
    const made = await installed()
    const tellEnded = vi.fn()
    expect(await serviceOf(made, tellEnded).remove(SEARCH, new Set())).toMatchObject({ ok: true })
    expect(rowsOf(made)).toEqual([SCORE])
    expect(tellEnded).not.toHaveBeenCalled()
  })

  it('tells the principal of the earlier version a package replaces, once, and never the principal of the version that replaces it', async () => {
    const made = createRig(site())
    rigs.push(made)
    heldVersion(made, [scoreDeclaration()])
    const tellEnded = vi.fn()
    const page = pageOf(await rootOf(made))
    expect(await serviceOf(made, tellEnded).install({ hintedUrl: ORIGIN, askedBy: STORE, page })).toMatchObject({ outcome: 'installed' })
    expect(made.integrations.entries().some((entry) => entry.origin === OTHER)).toBe(false)
    expect(made.integrations.entries().some((entry) => entry.origin === ORIGIN)).toBe(true)
    expect(tellEnded).toHaveBeenCalledExactlyOnceWith(integrationPrincipal(OTHER, 'score'))
    expect(tellEnded).not.toHaveBeenCalledWith(principalOf('score'))
  })

  it('removes as before in a build that has no door', async () => {
    const made = await installed()
    expect(await serviceOf(made, undefined).remove(SEARCH)).toMatchObject({ ok: true })
    expect(rowsOf(made)).toEqual([SCORE])
  })
})
