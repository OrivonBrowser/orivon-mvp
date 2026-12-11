// The offered files read against the integrations that hold keys: staged once, compared with the root each record holds, and only for a type that holds keys that runs
// from files, whether or not its declaration moved. A record that holds no root counts as other files. A content address is read once for the run; a version whose files
// cannot be fetched is a refusal, never a guess.
import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { createKeyFiles } from '../key-files.js'
import type { KeyFilesDeps } from '../key-files.js'
import type { InstallPlan } from '../install-plan.js'
import type { InstalledRow } from '../update-plan.js'

const ORIGIN = 'https://site.example'
const account = (id = 'signer'): Integration => ({ type: 'account', id, name: 'Signer', entry: 'account.html', descriptors: [] }) as unknown as Integration
const crypto = (id = 'coins'): Integration => ({ type: 'crypto', id, name: 'Coins', entry: 'crypto.html', codes: [] }) as unknown as Integration
const search = (id = 'search'): Integration => ({ type: 'search', id, name: 'Search', url: 'https://search.example/?q=%s' }) as Integration
const node = (id = 'node'): Integration => ({ type: 'network-node', id, name: 'Node', entry: 'node.html', codes: ['ETH_NET_0_1_READONLY'] }) as Integration

const rowOf = (declaration: Integration): InstalledRow => ({ id: `${ORIGIN}#${declaration.id}`, principal: integrationPrincipal(ORIGIN, declaration.id) ?? '', declaration, declarationHash: declarationHashOf(declaration) })
const planOf = (declarations: readonly Integration[], cid?: string): InstallPlan => ({
  origin: ORIGIN,
  read: {},
  root: cid === undefined ? undefined : { identity: `cid:${cid}`, type: 'ipfs', via: 'content', pointersVerified: true },
  items: declarations.map((declaration) => ({ id: `${ORIGIN}#${declaration.id}`, declaration, declarationHash: declarationHashOf(declaration) }))
}) as unknown as InstallPlan

/** Records that hold `accepted` as their bundle, over a store that stages the tree root `offered` or fails. */
function rig (accepted: string | undefined, offered: string | { readonly fails: string }) {
  const stage = vi.fn(async () => typeof offered === 'string' ? { ok: true, tree: { root: offered }, discard: async () => {} } : { ok: false, reason: offered.fails })
  const deps = { integrations: { grants: { get: () => accepted === undefined ? undefined : { bundleHash: accepted } } }, bundles: { stage } } as unknown as KeyFilesDeps
  return { stage, keyFiles: createKeyFiles(deps) }
}

describe('the offered files, read against the integrations that hold keys', () => {
  it('says an Account or a Crypto runs other files when the root differs from the one its record holds, and the other when it does not', async () => {
    for (const make of [account, crypto]) {
      const declaration = make()
      const other = await rig('sha256:old', 'sha256:new').keyFiles.read([rowOf(declaration)], planOf([declaration]))
      expect(other).toEqual({ ok: true, files: { root: 'sha256:new', moved: new Set([`${ORIGIN}#${declaration.id}`]) } })
      const same = await rig('sha256:old', 'sha256:old').keyFiles.read([rowOf(declaration)], planOf([declaration]))
      expect(same).toEqual({ ok: true, files: { root: 'sha256:old', moved: new Set() } })
    }
  })

  it('names only the integrations that hold keys, however many the site holds', async () => {
    const declarations = [account(), search(), node(), crypto()]
    const { keyFiles } = rig('sha256:old', 'sha256:new')
    const read = await keyFiles.read(declarations.map(rowOf), planOf(declarations))
    expect(read).toMatchObject({ ok: true, files: { moved: new Set([`${ORIGIN}#signer`, `${ORIGIN}#coins`]) } })
  })

  it('reads nothing for a type that holds no keys, an integration the site no longer declares and a key holder that runs from no files', async () => {
    const { stage, keyFiles } = rig('sha256:old', 'sha256:new')
    expect(await keyFiles.read([rowOf(search()), rowOf(node())], planOf([search(), node()]))).toEqual({ ok: true, files: undefined })
    expect(await keyFiles.read([rowOf(account())], planOf([]))).toEqual({ ok: true, files: undefined })
    const noFiles = { type: 'account', id: 'signer', name: 'Signer', descriptors: [] } as unknown as Integration
    expect(await keyFiles.read([rowOf(noFiles)], planOf([noFiles]))).toEqual({ ok: true, files: undefined })
    expect(stage).not.toHaveBeenCalled()
  })

  it('asks as one whose files moved when its record holds no root of files, never reading it as the files accepted', async () => {
    for (const make of [account, crypto]) {
      const declaration = make()
      const read = await rig(undefined, 'sha256:new').keyFiles.read([rowOf(declaration)], planOf([declaration]))
      expect(read).toEqual({ ok: true, files: { root: 'sha256:new', moved: new Set([`${ORIGIN}#${declaration.id}`]) } })
    }
  })

  it('reads the files for a key holder whose declaration moved as well, so the question is pinned to the files it was asked about', async () => {
    const { stage, keyFiles } = rig('sha256:old', 'sha256:new')
    const renamed = { ...account(), name: 'Renamed' } as Integration
    expect(await keyFiles.read([rowOf(account())], planOf([renamed]))).toEqual({ ok: true, files: { root: 'sha256:new', moved: new Set([`${ORIGIN}#signer`]) } })
    expect(stage).toHaveBeenCalledTimes(1)
    const sameRoot = await rig('sha256:new', 'sha256:new').keyFiles.read([rowOf(account())], planOf([renamed]))
    expect(sameRoot).toEqual({ ok: true, files: { root: 'sha256:new', moved: new Set() } })
  })

  it('refuses, and says why, when the offered files cannot be fetched', async () => {
    const { keyFiles } = rig('sha256:old', { fails: 'the gateway answered 502' })
    const read = await keyFiles.read([rowOf(account())], planOf([account()]))
    expect(read).toMatchObject({ ok: false, refusal: { code: 'bundle-unavailable' } })
    expect(read.ok === false && read.refusal.words).toContain('the gateway answered 502')
  })

  it('reads the files of a content address once, and again for another address or for a site with none', async () => {
    const { stage, keyFiles } = rig('sha256:old', 'sha256:new')
    const held = [rowOf(account())]
    await keyFiles.read(held, planOf([account()], 'bafy-one'))
    await keyFiles.read(held, planOf([account()], 'bafy-one'))
    expect(stage).toHaveBeenCalledTimes(1)
    await keyFiles.read(held, planOf([account()], 'bafy-two'))
    expect(stage).toHaveBeenCalledTimes(2)
    await keyFiles.read(held, planOf([account()]))
    await keyFiles.read(held, planOf([account()]))
    expect(stage).toHaveBeenCalledTimes(4)
  })
})
