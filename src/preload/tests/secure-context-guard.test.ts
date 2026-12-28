import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// test:changed reads src/preload/

// crypto.randomUUID() exists only in a secure context: a preload that calls it on a plain http page throws, and the page
// is left with no capability surface. The one file allowed it runs only behind navigator.credentials, itself secure-only.
const PRELOAD = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ALLOWED = new Set(['surface/webauthn-probe.ts'])

function sources (dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'tests' ? [] : sources(path)
    return entry.name.endsWith('.ts') ? [path] : []
  })
}

describe('preload sources', () => {
  it('call crypto.randomUUID() only where the page is a secure context', () => {
    const calls = sources(PRELOAD).flatMap((path) => {
      const file = relative(PRELOAD, path)
      if (ALLOWED.has(file)) return []
      return readFileSync(path, 'utf8').split('\n')
        .map((line, index) => ({ code: line.replace(/\/\/.*$/, ''), at: `${file}:${index + 1}` }))
        .filter(({ code }) => /randomUUID\s*\(/.test(code))
        .map(({ at }) => at)
    })
    expect(calls).toEqual([])
  })
})
