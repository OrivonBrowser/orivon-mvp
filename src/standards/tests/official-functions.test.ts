import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../official/index.js'

/** The functions each official module defines with the group each is in, as `official-functions.json` lists them: a provider built against the list answers every one, and a grant is asked per group. */
const RELEASED = JSON.parse(readFileSync(join(import.meta.dirname, 'official-functions.json'), 'utf8')) as Record<string, Record<string, string>>

const NOW = Object.fromEntries(OFFICIAL_MODULES.map((module) => [module.code, Object.fromEntries(Object.entries(module.functions).map(([name, definition]) => [name, definition.group]))]))

const ADDED = 'A provider built before the function was added lacks it, so the browser refuses that provider\'s whole code and sends every call for the code to the next provider, or to the node Orivon ships (Health says which). Add the function, with its group, to src/standards/tests/official-functions.json and record it under "### Changed for apps" in CHANGELOG.md as `standards/<CODE>`, with the providers to rebuild.'

const MOVED = 'A grant to the old group no longer covers the function, and one to the new group now does. Record it under "### Changed for apps" in CHANGELOG.md as `standards/<CODE>`, then change its group in src/standards/tests/official-functions.json.'

describe('the functions of the official modules', () => {
  it('are the ones the list names, so that a function added to a standard is noted for the release that carries it', () => {
    const added = Object.entries(NOW).flatMap(([code, names]) => Object.keys(names).filter((name) => !(name in (RELEASED[code] ?? {}))).map((name) => `${code}.${name}`))
    expect(added, ADDED).toEqual([])
  })

  it('are not fewer: a function taken out of a standard breaks every app and provider that calls it', () => {
    const removed = Object.entries(RELEASED).flatMap(([code, names]) => Object.keys(names).filter((name) => !(name in (NOW[code] ?? {}))).map((name) => `${code}.${name}`))
    expect(removed, 'Record it under "### Changed for apps" in CHANGELOG.md as `standards/<CODE>`, then remove the function from src/standards/tests/official-functions.json.').toEqual([])
  })

  it('are in the groups the list names: a function moved to another group changes what a grant to the old group lets a site call', () => {
    const moved = Object.entries(NOW).flatMap(([code, names]) => Object.entries(names).filter(([name, group]) => RELEASED[code]?.[name] !== undefined && RELEASED[code]?.[name] !== group).map(([name, group]) => `${code}.${name}: ${RELEASED[code]?.[name] ?? ''} to ${group}`))
    expect(moved, MOVED).toEqual([])
  })

  it('list every official module, none twice', () => {
    expect(Object.keys(RELEASED).sort()).toEqual(Object.keys(NOW).sort())
  })
})
