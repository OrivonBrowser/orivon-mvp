// The profile a private window needs before it can open an `ipfs://` or `ipns://` address: one whose normal start added the package that
// reads them, and allowed it in private windows.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { closeElectron, profileDirOf } from './launch-electron.mjs'
import { launchShell } from './qa-helpers.js'
import { waitFor } from './smoke-helpers.mjs'

/**
 * A profile whose first start added the package that reads `ipfs://`, kept for the private window: a private session adds no package, so what reads an address there is what
 * a normal start left in the profile it stands on, and an added row runs in a private window only once the person allows it there (`privateWindows`). No site is added to it,
 * so the private window's sites are the ones it loads for the first time. The launch that reuses it removes it at its close.
 */
export async function profileThatReadsIpfs (env: Record<string, string>): Promise<string> {
  const first = await launchShell({ env })
  const kept = profileDirOf(first.app) as string
  let added = false
  try {
    added = await waitFor(() => readInstalledEntries(kept).some((entry) => entry.type === 'protocol' && entry.key === 'ipfs'), 90_000)
  } finally {
    await closeElectron(first.app, { keepProfile: added })
  }
  expect(added, 'the first start added the package that reads ipfs://').toBe(true)
  const file = join(kept, 'integrations', 'installed.json')
  const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ origin?: string, type: string, key: string, privateWindows?: boolean }> }
  // Every row of the package: the reader reads for the rows of the person's load order that the package brings with it, and a private window holds only the rows allowed there.
  const origins = new Set(record.entries.filter((entry) => entry.type === 'protocol' && entry.key === 'ipfs').map((entry) => entry.origin))
  for (const entry of record.entries) if (origins.has(entry.origin)) entry.privateWindows = true
  writeFileSync(file, JSON.stringify(record))
  return kept
}
