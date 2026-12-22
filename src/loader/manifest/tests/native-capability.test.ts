// `capabilities.native`: an integration's network node names the programs it runs; a site and every other type are refused.
import { describe, expect, it } from 'vitest'
import type { Capabilities } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'

const PROGRAM = { name: 'claude-code', title: 'Claude Code', file: 'claude', places: ['~/.local/bin'], commands: { chat: ['--model', '{model}', '--system', '{system}'] }, slots: { model: 'word', system: 'file' }, env: ['LANG'], refuseWhile: ['/etc/claude-code', 'HKLM\\SOFTWARE\\Policies\\ClaudeCode'] }
const NATIVE: Capabilities['native'] = { programs: [PROGRAM as never] }

const manifest = (fields: Record<string, unknown>): ReturnType<typeof parseManifest> =>
  parseManifest(JSON.stringify({ orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, ...fields }))

const node = (native: unknown, type = 'network-node'): ReturnType<typeof parseManifest> =>
  manifest({ integrations: [{ type, id: 'n', name: 'N', codes: ['ETH_NET_0_1'], entry: 'index.html', capabilities: { native } }] })

const reasonOf = (result: ReturnType<typeof parseManifest>): string => result.ok ? (result.manifest.integrations === undefined ? 'skipped' : 'accepted') : result.reason

describe('capabilities.native', () => {
  it('is read for a network node, whole', () => {
    const result = node(NATIVE)
    expect(result.ok && result.manifest.integrations?.[0]?.capabilities?.native).toEqual(NATIVE)
  })

  it('is refused for a site', () => {
    expect(reasonOf(manifest({ capabilities: { native: NATIVE } }))).toContain('only an integration')
  })

  it('is refused for any other type', () => {
    for (const type of ['search', 'name-resolution', 'ai-agent', 'payment', 'account', 'crypto']) {
      const extra = type === 'search' ? { url: 'https://s.example/?q=%s' } : {}
      const result = manifest({ integrations: [{ type, id: 'x', name: 'X', entry: 'index.html', capabilities: { native: NATIVE }, ...extra }] })
      expect(reasonOf(result), type).not.toBe('accepted')
    }
  })

  it('refuses a path for a file, a slot no list declares, a relative folder and more than four programs', () => {
    const bad = [
      { ...PROGRAM, file: '/usr/bin/claude' },
      { ...PROGRAM, file: '..\\claude.exe' },
      { ...PROGRAM, commands: { c: ['{nope}'] } },
      { ...PROGRAM, places: ['bin'] },
      { ...PROGRAM, env: ['A=B'] },
      { ...PROGRAM, refuseWhile: ['relative'] },
      { ...PROGRAM, name: 'Upper' },
      { ...PROGRAM, shell: true }
    ]
    for (const program of bad) expect(reasonOf(node({ programs: [program] })), JSON.stringify(program)).not.toBe('accepted')
    expect(reasonOf(node({ programs: Array.from({ length: 5 }, (_, at) => ({ ...PROGRAM, name: `p${String(at)}` })) }))).not.toBe('accepted')
    expect(reasonOf(node({ programs: [PROGRAM, PROGRAM] }))).not.toBe('accepted')
  })
})
