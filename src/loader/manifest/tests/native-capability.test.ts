// `capabilities.native`: the programs a declaration names. Only a network node's declaration may name them, and no site's manifest.

import { describe, expect, it } from 'vitest'
import { INTEGRATION_TYPES, NETWORK_FREE_TYPES } from '../../../contracts/index.js'
import type { Integration, NativeCapability } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'
import { SAMPLES } from './integration-samples.js'

const PROGRAM = {
  name: 'claude-code',
  title: 'Claude Code',
  file: 'claude',
  places: ['~/.local/bin', '/usr/local/bin'],
  commands: { run: ['--model', 'opus', '{"a":1}', '{model}'], version: ['--version'] },
  env: ['ANTHROPIC_BASE_URL'],
  refuseWhile: ['/etc/claude-code/managed-settings.json', 'HKLM\\SOFTWARE\\Policies\\ClaudeCode']
}
const NATIVE = { programs: [PROGRAM] }

const manifestWith = (fields: Record<string, unknown>): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, ...fields
})

/** What the reader makes of `native` on a declaration of `type`: the capability read, or the reason it refuses the manifest. */
function asDeclared (declaration: Integration, native: unknown): NativeCapability | undefined | string {
  const result = parseManifest(manifestWith({ integrations: [{ ...declaration, capabilities: { native } }] }))
  return result.ok ? result.manifest.integrations?.[0]?.capabilities?.native : result.reason
}

const asNode = (native: unknown): NativeCapability | undefined | string => asDeclared(SAMPLES['network-node'], native)
const withProgram = (change: Record<string, unknown>): unknown => ({ programs: [{ ...PROGRAM, ...change }] })

describe('capabilities.native', () => {
  it('is read as written on a network node', () => {
    expect(asNode(NATIVE)).toEqual(NATIVE)
  })

  it('is refused on a site\'s manifest', () => {
    const result = parseManifest(manifestWith({ capabilities: { native: NATIVE } }))
    expect(result.ok ? '' : result.reason).toContain('capabilities.native is refused: only an integration\'s declaration may run a program')
  })

  it.each(INTEGRATION_TYPES.filter((type) => type !== 'network-node' && type !== 'library'))('is refused on a %s declaration', (type) => {
    const network = (NETWORK_FREE_TYPES as readonly string[]).includes(type)
    expect(asDeclared(SAMPLES[type], NATIVE)).toContain(network ? 'integrations[0].capabilities.native is refused' : `integrations[0].capabilities.native is refused: only a network-node integration may run a program`)
  })

  it.each([
    ['no program', { programs: [] }],
    ['five programs', { programs: [1, 2, 3, 4, 5].map((n) => ({ ...PROGRAM, name: `p${String(n)}` })) }],
    ['the same name twice', { programs: [PROGRAM, PROGRAM] }],
    ['an unknown member', { programs: [PROGRAM], shell: true }],
    ['an unknown member of a program', withProgram({ shell: true })],
    ['a name that is no id', withProgram({ name: 'Claude Code' })],
    ['a title with a line break', withProgram({ title: 'Claude\nCode' })],
    ['an empty title', withProgram({ title: '' })],
    ['a file that is a path', withProgram({ file: '/usr/bin/claude' })],
    ['a file under the folder above', withProgram({ file: '../claude' })],
    ['a file with a backslash', withProgram({ file: 'a\\claude' })],
    ['a relative place', withProgram({ places: ['bin'] })],
    ['a place that climbs', withProgram({ places: ['~/../x'] })],
    ['a place on a share', withProgram({ places: ['//host/share'] })],
    ['a place on a share written with mixed slashes', withProgram({ places: ['/\\host/share'] })],
    ['a refusal path on a share', withProgram({ refuseWhile: ['\\\\host\\share\\x'] })],
    ['nine places', withProgram({ places: Array.from({ length: 9 }, () => '/usr/bin') })],
    ['no command', withProgram({ commands: {} })],
    ['nine commands', withProgram({ commands: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`c${String(i)}`, []])) })],
    ['a command that is no list', withProgram({ commands: { run: 'claude' } })],
    ['an argument that is no text', withProgram({ commands: { run: [1] } })],
    ['slots, which a program has none of', withProgram({ slots: { model: 'word' } })],
    ['an env name with an equals sign', withProgram({ env: ['A=B'] })],
    ['an empty refusal path', withProgram({ refuseWhile: [''] })],
    ['a relative refusal path', withProgram({ refuseWhile: ['relative'] })],
    ['an empty list of places', withProgram({ places: [] })],
    ['a name with a capital', withProgram({ name: 'Upper' })]
  ])('refuses %s', (_what, native) => {
    expect(asNode(native)).toContain('integrations[0].capabilities.native')
  })
})
