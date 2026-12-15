import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GATEWAY_TABLE } from '../gateway-table.js'
import { LINK_GATEWAY_TABLE, createLinkGatewayTable } from '../link-gateway-table.js'

describe('the table of link hosts in force', () => {
  it('starts empty and holds what it is given, in order', () => {
    const table = createLinkGatewayTable()
    expect(table.list()).toEqual([])
    table.set([{ host: 'a.example', namespace: 'one:' }, { host: 'b.example', namespace: 'two:' }])
    expect(table.list().map((gateway) => gateway.host)).toEqual(['a.example', 'b.example'])
  })

  it('holds a host for each scheme that lists it: two integrations may list one host', () => {
    const table = createLinkGatewayTable()
    table.set([{ host: 'a.example', namespace: 'one:' }, { host: 'a.example', namespace: 'two:' }])
    expect(table.list()).toEqual([{ host: 'a.example', namespace: 'one:' }, { host: 'a.example', namespace: 'two:' }])
    expect(table.firstFor('two:')).toEqual({ host: 'a.example', namespace: 'two:' })
  })

  it('answers the first host in force for a scheme, and none for a scheme with none or a top-level domain', () => {
    const table = createLinkGatewayTable()
    table.set([{ host: 'a.example', namespace: 'one:' }, { host: 'b.example', namespace: 'one:' }])
    expect(table.firstFor('one:')?.host).toBe('a.example')
    expect(table.firstFor('two:')).toBeUndefined()
    expect(table.firstFor('.one')).toBeUndefined()
  })

  it('keeps a copy: a list handed in and changed later changes nothing held', () => {
    const table = createLinkGatewayTable()
    const given = [{ host: 'a.example', namespace: 'one:' }]
    table.set(given)
    given[0] = { host: 'evil.example', namespace: 'one:' }
    expect(table.firstFor('one:')?.host).toBe('a.example')
  })

  it('is no part of the table that opens an address as a name', () => {
    LINK_GATEWAY_TABLE.set([{ host: 'a.example', namespace: 'one:' }])
    expect(GATEWAY_TABLE.list()).toEqual([])
    LINK_GATEWAY_TABLE.set([])
  })
})

describe('who reads the table of link hosts', () => {
  /** The files of `src` that are not specs and are not tests' support, by path under `src`. */
  function sources (dir: string, found: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        if (name !== 'tests' && name !== 'node_modules') sources(path, found)
      } else if (/\.tsx?$/.test(name) && !/\.test(-helpers)?\.ts$/.test(name)) found.push(path)
    }
    return found
  }

  it('is read by the copied web link alone, and fed by the registry\'s follower alone: no rule that opens an address, no fetch and no request handler imports it', () => {
    const src = join(import.meta.dirname, '..', '..', '..')
    const importers = sources(src).filter((path) => /link-gateway-table\.js'/.test(readFileSync(path, 'utf8'))).map((path) => relative(src, path))
    expect(importers.sort()).toEqual(['main/integrations/gateways-subsystem.ts', 'main/integrations/link-gateways-in-force.ts', 'main/os/web-link.ts'])
  })
})
