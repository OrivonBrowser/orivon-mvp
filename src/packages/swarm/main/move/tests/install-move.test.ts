import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../../broker/policy/principal.js'
import { clearHostOffers, hostOfferOf } from '../../../../../main/integration-host/host-offer-hook.js'
import { SWARM_NODE_ID } from '../../../integration/declaration.js'
import { lendPreviousNode } from '../install-move.js'
import { NOT_MOVED_WORDS, PREVIOUS_FOLDER } from '../previous-node.js'

const noted = vi.hoisted(() => [] as Array<{ area: string, code?: string, summary: string }>)
vi.mock('electron', () => ({ safeStorage: {} }))
vi.mock('../../../../../main/diagnostics/problem-hook.js', () => ({ noteProblem: (problem: { area: string, code?: string, summary: string }) => { noted.push(problem); return undefined } }))

const ORIGIN = 'https://swarm.example'
const principal = integrationPrincipal(ORIGIN, SWARM_NODE_ID)!
const broker = (): undefined => undefined

afterEach(() => { clearHostOffers(); noted.length = 0 })

describe('lending the earlier node to the node page', () => {
  it('lends it to the node declaration\'s principal in a profile', () => {
    lendPreviousNode({ folder: '/profile', isPrivate: false, origin: ORIGIN, broker })
    expect(hostOfferOf(principal)).toBeTypeOf('function')
    expect(hostOfferOf(integrationPrincipal(ORIGIN, 'other')!)).toBeUndefined()
  })

  it('moves nothing in a private session, and nothing without a profile folder', () => {
    lendPreviousNode({ folder: '/profile', isPrivate: true, origin: ORIGIN, broker })
    lendPreviousNode({ folder: undefined, isPrivate: false, origin: ORIGIN, broker })
    expect(hostOfferOf(principal)).toBeUndefined()
  })

  it('reports a move it cannot go on with in fixed words and a short code, never a path or a secret', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-lend-'))
    try {
      mkdirSync(join(folder, PREVIOUS_FOLDER, 'postage'), { recursive: true })
      writeFileSync(join(folder, PREVIOUS_FOLDER, 'postage', 'batch.bin'), 'stamps')
      lendPreviousNode({ folder, isPrivate: false, origin: ORIGIN, broker: () => ({ secrets: { encrypt: async (_who: unknown, plain: Uint8Array) => plain, decrypt: async (_who: unknown, sealed: Uint8Array) => sealed } as never }) })
      expect(await hostOfferOf(principal)?.()).toBeUndefined()
      expect(noted).toEqual([{ area: 'swarm-node-move', code: 'no-key-found', summary: NOT_MOVED_WORDS }])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
