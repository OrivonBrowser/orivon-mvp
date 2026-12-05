import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { resolverDeclaration } from '../../integrations/tests/support.js'
import { pendingNamespacesOf } from '../pending.js'
import { createPreinstallRecord } from '../record.js'
import { listedFrom } from './site-fixture.js'

const ORIGIN = 'https://app.example.com'
const rigs: Rig[] = []
const dirs: string[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function listedResolver (namespaces: readonly string[]) {
  const made = createRig({ site: { integrations: [resolverDeclaration('names', namespaces), standardDeclaration()], files: { 'trade.json': tradeFile() } } })
  rigs.push(made)
  return await listedFrom(made, ['names', 'trade'])
}
const profile = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-pending-')); dirs.push(dir); return dir }

describe('the namespaces of the name resolvers a build adds that are not added yet', () => {
  it('are the namespaces the packets declare, until the record says the packet is added', async () => {
    const userData = profile()
    const pending = pendingNamespacesOf([await listedResolver(['.eth', '.og'])], userData, false)
    expect([...await pending()].sort()).toEqual(['.eth', '.og'])
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    expect([...await pending()].sort(), 'a try under way is not an added packet').toEqual(['.eth', '.og'])
    record.finish(ORIGIN, 'installed', true)
    expect(await pending()).toEqual([])
  })

  it('stay while a try may be made again, and end when the tries are used up or the profile held the packet already', async () => {
    const userData = profile()
    const pending = pendingNamespacesOf([await listedResolver(['.eth'])], userData, false)
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'refused-error', true)
    expect(await pending()).toEqual(['.eth'])
    record.giveUp(ORIGIN, 'refused-error')
    expect(await pending()).toEqual([])
    const other = profile()
    const present = createPreinstallRecord({ userData: other, log: () => {} })
    present.start(ORIGIN)
    present.finish(ORIGIN, 'present', true)
    expect(await pendingNamespacesOf([await listedResolver(['.eth'])], other, false)()).toEqual([])
  })

  it('leave `*` out, since the engine row always holds it, and name nothing for a private session or a packet whose files are not the listed ones', async () => {
    const userData = profile()
    expect(await pendingNamespacesOf([await listedResolver(['*', '.eth'])], userData, false)()).toEqual(['.eth'])
    expect(await pendingNamespacesOf([await listedResolver(['.eth'])], userData, true)()).toEqual([])
    const listed = await listedResolver(['.eth'])
    expect(await pendingNamespacesOf([{ ...listed, read: async () => new Map() }], userData, false)()).toEqual([])
    expect(await pendingNamespacesOf([{ ...listed, read: undefined }], userData, false)()).toEqual([])
  })
})
