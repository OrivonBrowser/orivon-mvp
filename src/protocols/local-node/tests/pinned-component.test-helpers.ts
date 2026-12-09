// What the tests of a pinned component share: the fixture component's files written to a directory, and the pins a build would hold for them.
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tourFixture } from '@orivon/shim/wasi-p2/tests/support/component-fixture.js'
import type { PinnedFile } from '../protocol.js'

export const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** Writes the fixture as `<name>` files into `directory` and returns the pins a build would hold for them. */
export async function install (directory: string, name: string, glue = tourFixture().glue): Promise<PinnedFile[]> {
  const pins: PinnedFile[] = []
  const glueBytes = Buffer.from(glue)
  await writeFile(join(directory, `${name}.js`), glueBytes)
  pins.push({ name: `${name}.js`, bytes: glueBytes.length, sha256: sha(glueBytes) })
  for (const [file, bytes] of tourFixture().cores) {
    await writeFile(join(directory, file), bytes)
    pins.push({ name: file, bytes: bytes.length, sha256: sha(bytes) })
  }
  return pins
}
