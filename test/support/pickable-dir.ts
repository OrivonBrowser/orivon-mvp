import { mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../qa-artifacts/pickable/', import.meta.url))

/**
 * A fresh directory for a file or folder a spec hands to a picker or drops on a page, made inside the repository's
 * gitignored `qa-artifacts/`. Never `os.tmpdir()` for these: a run may place it under `/dev/shm`, `/run` or macOS's
 * `/private/var`, which the broker's picker refuses as a system folder (and, for `/dev/shm`, Chromium's file-access list
 * refuses a drop from too), so the pick answers a cancel or the drop never arrives, with no error saying why.
 */
export function pickableDir (prefix: string): string {
  mkdirSync(ROOT, { recursive: true })
  return mkdtempSync(join(ROOT, prefix))
}
