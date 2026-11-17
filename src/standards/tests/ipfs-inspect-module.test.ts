// IPFS_0_2's `inspect` group: previewInspect is answered by the browser alone, takes bounded options, and answers a bounded record whose picture is optional.
import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()

describe('IPFS_0_2 inspecting a folder', () => {
  const cid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

  it('keeps previewInspect in a group of its own that only the browser answers, at the preview\'s low risk, apart from the group that only shows a tab', () => {
    expect([...registry.functionsFor('IPFS_0_2', ['inspect'])]).toEqual(['previewInspect', 'previewInspectFolder'])
    expect(registry.isCoreAnswered('IPFS_0_2', 'inspect')).toBe(true)
    expect(registry.riskOf('IPFS_0_2', 'inspect')).toBe(2)
    expect(registry.riskOf('IPFS_0_2', 'inspect') as number).toBeLessThan(registry.riskOf('IPFS_0_2', 'store') as number)
    expect([...registry.functionsFor('IPFS_0_2', ['preview'])]).toEqual(['previewOpen'])
  })

  it('looks at a folder with no confirmation, and takes the content id and options that are optional and bounded', () => {
    expect(registry.needsConfirmation('IPFS_0_2', 'previewInspect')).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'previewInspect', [cid]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'previewInspect', [cid, {}]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'previewInspect', [cid, { path: 'a.html', width: 640, height: 400, fullPage: true, settleMs: 0 }]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'previewInspect', []).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'previewInspect', [cid, {}, {}]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'previewInspect', ['x'.repeat(201)]).ok).toBe(false)
    for (const options of [{ width: 319 }, { width: 1921 }, { height: 199 }, { height: 1441 }, { settleMs: 5001 }, { fullPage: 1 }, { path: 'x'.repeat(1025) }, { other: true }]) {
      expect(registry.checkCall('IPFS_0_2', 'previewInspect', [cid, options]).ok, JSON.stringify(options)).toBe(false)
    }
  })

  it('answers a record whose picture, text, lines and counts are bounded, with the picture and its fields optional', () => {
    const plain = { status: 'timeout', title: '', errors: [], console: [], loads: [], omitted: 0, text: '', textCut: false }
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', plain).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', { ...plain, screenshot: new Uint8Array(3), mediaType: 'image/png', width: 10, height: 6, cut: false }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', { ...plain, status: 'fine' }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', { ...plain, mediaType: 'image/gif' }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', { ...plain, errors: Array.from({ length: 21 }, () => ({ message: 'm', source: 's', line: 1 })) }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', { ...plain, text: 'x'.repeat(16_385) }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', { ...plain, screenshot: new Uint8Array(262_145) }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', true).ok).toBe(false)
  })

  it('has a conformance vector for a text that is no content id', () => {
    const vector = (OFFICIAL_MODULES.find((module) => module.code === 'IPFS_0_2')?.behaviour.vectors ?? []).find((entry) => entry.fn === 'previewInspect')
    expect(vector).toMatchObject({ args: ['not a content id'], expect: { kind: 'error', code: 'invalid' } })
  })

  it('looks at a folder handed in as a CAR with no confirmation, takes a CAR of at most one chunk of an import and the same options, and answers the same record', () => {
    const car = new Uint8Array(8)
    expect(registry.needsConfirmation('IPFS_0_2', 'previewInspectFolder')).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'previewInspectFolder', [car]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'previewInspectFolder', [new Uint8Array(983_040), { path: 'a.html', width: 640, height: 400, fullPage: true, settleMs: 0 }]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'previewInspectFolder', [new Uint8Array(983_041)]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'previewInspectFolder', []).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'previewInspectFolder', ['bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi']).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'previewInspectFolder', [car, {}, {}]).ok).toBe(false)
    for (const options of [{ width: 319 }, { height: 1441 }, { settleMs: 5001 }, { other: true }]) {
      expect(registry.checkCall('IPFS_0_2', 'previewInspectFolder', [car, options]).ok, JSON.stringify(options)).toBe(false)
    }
    const plain = { status: 'timeout', title: '', errors: [], console: [], loads: [], omitted: 0, text: '', textCut: false }
    expect(registry.checkResult('IPFS_0_2', 'previewInspectFolder', plain).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'previewInspectFolder', { ...plain, status: 'fine' }).ok).toBe(false)
  })

  it('has a conformance vector for bytes that are no CAR', () => {
    const vector = (OFFICIAL_MODULES.find((module) => module.code === 'IPFS_0_2')?.behaviour.vectors ?? []).find((entry) => entry.fn === 'previewInspectFolder')
    expect(vector).toMatchObject({ args: ['0102030405'], expect: { kind: 'error', code: 'invalid' } })
  })
})
