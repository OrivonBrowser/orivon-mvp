import { afterEach, describe, expect, it } from 'vitest'
import { mayReplace, withoutOrigin } from '../package-replace.js'
import { createRig, scoreDeclaration, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER, heldVersion } from './page-install-rig.js'

const STORE = 'https://store.example'
const HOLDER = 'https://holder.example'
const names = (askedBy?: string): Parameters<typeof mayReplace>[0] => ({ of: (origin) => origin === HOLDER ? { origin, name: 'com.example.pkg', title: 'P', ...(askedBy === undefined ? {} : { askedBy }) } : undefined })

describe('who may replace the version of a package that is held', () => {
  it('is the origin that holds it, and the page that asked for the version it was added from', () => {
    expect(mayReplace(names(), HOLDER, HOLDER)).toBe(true)
    expect(mayReplace(names(STORE), HOLDER, STORE)).toBe(true)
  })

  it('is no other page, and no page at all when no page asked for the version held', () => {
    expect(mayReplace(names(STORE), HOLDER, 'https://other.example')).toBe(false)
    expect(mayReplace(names(), HOLDER, STORE)).toBe(false)
    expect(mayReplace(names(STORE), HOLDER, 'https://store.example.evil.example')).toBe(false)
  })

  it('does not take an origin that only looks like the one that asked', () => {
    expect(mayReplace(names(STORE), HOLDER, 'http://store.example')).toBe(false)
    expect(mayReplace(names(STORE), HOLDER, 'https://store.example:8443')).toBe(false)
  })
})

describe('the registry as it reads once a version is gone', () => {
  const rigs: Rig[] = []
  afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

  it('has none of the rows of the origin, and the room they took', () => {
    const made = createRig()
    rigs.push(made)
    heldVersion(made, [scoreDeclaration(), searchDeclaration()])
    const before = { rows: made.integrations.roomForRows(), records: made.integrations.roomForRecords(), entries: made.integrations.entries().length }
    const view = withoutOrigin(made.integrations, OTHER)
    expect(view.entries().some((entry) => entry.origin === OTHER)).toBe(false)
    expect(view.entries().length).toBeLessThan(before.entries)
    expect(view.roomForRows()).toBe(before.rows + (before.entries - view.entries().length))
    expect(view.roomForRecords()).toBe(before.records + 2)
  })

  it('leaves the service it reads from as it was', () => {
    const made = createRig()
    rigs.push(made)
    heldVersion(made, [scoreDeclaration()])
    const before = made.integrations.entries().length
    withoutOrigin(made.integrations, OTHER)
    expect(made.integrations.entries()).toHaveLength(before)
  })

  it('changes nothing for an origin that holds nothing', () => {
    const made = createRig()
    rigs.push(made)
    heldVersion(made, [scoreDeclaration()])
    const view = withoutOrigin(made.integrations, 'https://nobody.example')
    expect(view.entries()).toHaveLength(made.integrations.entries().length)
    expect(view.roomForRows()).toBe(made.integrations.roomForRows())
    expect(view.roomForRecords()).toBe(made.integrations.roomForRecords())
  })
})
