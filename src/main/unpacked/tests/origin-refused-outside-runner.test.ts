// A folder's origin is accepted by the install only through the flag the folder's runner puts in its own deps. The same files at the same origin, handed to the
// install runner with every other dep of the folder's and no flag, are refused by the plan: nothing is asked, pinned or written, which is what any other route to
// the install meets.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scoreSiteFiles } from '../../../../test/apps/integrations/score-site/site.mjs'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { createInstallRunner } from '../../integrations/install-runner.js'
import { SCORE_BASE } from '../../integrations/tests/install-rig.js'
import { readFolder } from '../folder-read.js'
import { unpackedRunnerDeps } from '../unpacked-runner.js'
import { unpackedRig } from './unpacked-rig.js'
import type { UnpackedRig } from './unpacked-rig.js'

const rigs: UnpackedRig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
  vi.restoreAllMocks()
})

/** The folder's own deps for a folder holding a score provider, and the flag-free copy of them. */
async function depsOf () {
  const rig = unpackedRig()
  rigs.push(rig)
  rig.put(scoreSiteFiles({ scoreAddress: SCORE_BASE, feedUrl: 'ipfs://bafy', declare: ['score'] }))
  const read = await readFolder(rig.folder)
  if (!read.ok) throw new Error(read.reason)
  const own = unpackedRunnerDeps(rig.made.deps, rig.made.userData, read)
  const { unpacked: _flag, ...withoutFlag } = own
  return { rig, read, own, withoutFlag }
}

describe('the origin of a folder, handed to the install without the folder\'s flag', () => {
  it('is refused as an unsafe origin, and nothing is asked, pinned or written', async () => {
    const { rig, read, withoutFlag } = await depsOf()
    expect(withoutFlag).not.toHaveProperty('unpacked')
    const result = await createInstallRunner(withoutFlag).install({ hintedUrl: `${read.origin}/`, caller: undefined })
    expect(result).toMatchObject({ outcome: 'refused', refusals: [{ code: 'unsafe-origin' }] })
    expect(rig.made.asked).toEqual([])
    expect(rig.made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(await rig.made.bundles.pinnedHash(read.origin)).toBeUndefined()
  })

  it('is accepted by the same files and deps once the flag is set, so the flag alone is what the refusal rests on', async () => {
    const { rig, read, own } = await depsOf()
    expect(own.unpacked).toBe(true)
    expect(await createInstallRunner(own).install({ hintedUrl: `${read.origin}/`, caller: undefined })).toMatchObject({ outcome: 'installed' })
    expect(rig.made.asked).toHaveLength(1)
  })
})
