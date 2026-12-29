// The canary's scripts name files of this repository as plain strings, read only on a runner: a file that moved would fail there, one night later.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SCRIPTS = resolve(import.meta.dirname, '..')

describe('the paths the canary scripts name', () => {
  it('are all files of this repository', () => {
    const missing = readdirSync(SCRIPTS)
      .filter((file) => file.startsWith('eth-canary') && file.endsWith('.mjs'))
      .flatMap((file) => [...readFileSync(resolve(SCRIPTS, file), 'utf8').matchAll(/'((?:src|test)\/[\w./-]+\.(?:ts|mjs))'/g)].map((match) => `${file}: ${match[1] as string}`))
      .filter((named) => !existsSync(resolve(SCRIPTS, '../..', named.slice(named.indexOf(' ') + 1))))
    expect(missing).toEqual([])
  })
})
