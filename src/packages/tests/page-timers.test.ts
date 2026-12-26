// A package's code runs in a page unless it is under `main/`, and a page's timer is a number: `timer.unref()` throws there, though the types, which are Node's, allow it. So a page's
// code calls `unref` only where there is one (`timer.unref?.()`), and this reads every file for a line that does not.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ROOT, sourcesUnder } from './privilege-scan.js'

// test:changed reads src/packages/

const runsInNode = (path: string): boolean => /\/(?:main|e2e)\//.test(path)

it('no code of a package that may run in a page calls unref on a timer without looking', () => {
  const files = sourcesUnder('src/packages').filter((path) => !runsInNode(path))
  expect(files).toContain('src/packages/ipfs/node/publish-port.ts')
  const offending = files.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((line) => /\w\.unref\(\)/.test(line)).map((line) => `${path}: ${line.trim()}`))
  expect(offending).toEqual([])
})
