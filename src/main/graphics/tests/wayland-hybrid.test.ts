import { describe, expect, it } from 'vitest'
import { cardOfRenderer, chooseHybrid, driverFilesOf, hybridRecordFrom, CARD_SWITCHES, CARD_VARIABLES } from '../wayland-hybrid.js'
import type { HybridInputs } from '../wayland-hybrid.js'

const ICD = '/usr/share/vulkan/icd.d'
const FILES = ['intel_hasvk_icd.json', 'intel_icd.json', 'intel_icd.i686.json', 'nvidia_icd.json', 'lvp_icd.json', 'radeon_icd.json', 'nouveau_icd.json'].map((name) => `${ICD}/${name}`)
const INTEL = { vendor: 0x8086, bootVga: true }
const NVIDIA = { vendor: 0x10de, bootVga: false }
const AMD = { vendor: 0x1002, bootVga: false }

const inputs = (over: Partial<HybridInputs> = {}): HybridInputs => ({ platform: 'linux', ozone: 'wayland', env: {}, hasSwitch: () => false, cards: [INTEL, NVIDIA], icdFiles: FILES, drew: null, ...over })

describe('an Intel and an NVIDIA card in a Wayland session', () => {
  it('limits Vulkan to the card the start-up screen is on, until a run has drawn', () => {
    expect(chooseHybrid(inputs())).toEqual({ card: 'intel', why: 'boot-display', driverFiles: `${ICD}/intel_hasvk_icd.json:${ICD}/intel_icd.json` })
    const nvidiaBoot = [{ vendor: 0x8086, bootVga: false }, { vendor: 0x10de, bootVga: true }]
    expect(chooseHybrid(inputs({ cards: nvidiaBoot }))).toMatchObject({ card: 'nvidia', why: 'boot-display' })
  })

  it('takes the card the last run drew on over the start-up screen', () => {
    expect(chooseHybrid(inputs({ drew: 'nvidia' }))).toEqual({ card: 'nvidia', why: 'drew-last-run', driverFiles: `${ICD}/nvidia_icd.json` })
  })
})

describe('any other computer or start changes nothing', () => {
  it.each([
    ['Windows', { platform: 'win32', ozone: '' }, 'not-linux'],
    ['macOS', { platform: 'darwin', ozone: '' }, 'not-linux'],
    ['X11', { ozone: 'x11' }, 'not-wayland'],
    ['one Intel card', { cards: [INTEL] }, 'not-two-cards'],
    ['one NVIDIA card', { cards: [{ ...NVIDIA, bootVga: true }] }, 'not-two-cards'],
    ['software drawing, no card', { cards: [] }, 'not-two-cards'],
    ['a virtual card', { cards: [{ vendor: 0x1af4, bootVga: true }] }, 'not-two-cards'],
    ['AMD alone', { cards: [AMD] }, 'not-two-cards'],
    ['AMD with NVIDIA', { cards: [AMD, NVIDIA] }, 'not-two-cards'],
    ['AMD with Intel', { cards: [INTEL, AMD] }, 'not-two-cards'],
    ['all three', { cards: [INTEL, NVIDIA, AMD] }, 'not-two-cards'],
    ['NVIDIA with the open driver', { icdFiles: [`${ICD}/intel_icd.json`, `${ICD}/nouveau_icd.json`] }, 'no-driver-file'],
    ['no Intel Vulkan driver', { icdFiles: [`${ICD}/nvidia_icd.json`] }, 'no-driver-file']
  ] as const)('%s', (_name, over, skip) => {
    expect(chooseHybrid(inputs(over))).toEqual({ skip })
  })

  it.each(CARD_VARIABLES)('%s already set: the choice made outside stands', (name) => {
    expect(chooseHybrid(inputs({ env: { [name]: '1' } }))).toEqual({ skip: 'chosen-by-environment' })
    expect(chooseHybrid(inputs({ env: { [name]: '' } }))).toHaveProperty('card')
  })

  it.each(CARD_SWITCHES)('--%s given', (name) => {
    expect(chooseHybrid(inputs({ hasSwitch: (asked) => asked === name }))).toEqual({ skip: 'chosen-by-switch' })
  })
})

describe('the drivers of a card', () => {
  it('are its own files for this processor, none of another card\'s', () => {
    expect(driverFilesOf('nvidia', ['/etc/vulkan/icd.d/nvidia_icd.x86_64.json', '/x/nvidia_icd.i686.json', '/x/nvidia_layers.json'])).toBe('/etc/vulkan/icd.d/nvidia_icd.x86_64.json')
    expect(driverFilesOf('intel', [`${ICD}/lvp_icd.json`])).toBe('')
  })
})

describe('the card a renderer names', () => {
  it.each([
    ['ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2), OpenGL ES 3.2)', 'intel'],
    ['ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 3050 Laptop GPU/PCIe/SSE2, OpenGL ES 3.2)', 'nvidia'],
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', null],
    ['llvmpipe (LLVM 17.0.6, 256 bits)', null],
    ['AMD Radeon', null],
    [undefined, null]
  ])('%s', (renderer, card) => {
    expect(cardOfRenderer(renderer)).toBe(card)
  })
})

describe('the record', () => {
  it('reads the guard\'s fields and the card that drew, and anything else as none', () => {
    const revert = { at: '2026-12-29T00:00:00.000Z', why: 'gpu-crash' }
    expect(hybridRecordFrom({ drew: 'nvidia', pendingWindow: true, revert })).toEqual({ drew: 'nvidia', pendingWindow: true, revert })
    for (const bad of [undefined, null, 'x', {}, { drew: 'amd' }]) expect(hybridRecordFrom(bad)).toEqual({ drew: null, pendingWindow: false, revert: null })
  })
})
