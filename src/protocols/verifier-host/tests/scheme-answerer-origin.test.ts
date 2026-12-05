// A mount tells main the origin of the page whose space the key stands for, so main can stamp it with the site's generation; a partition that names its own generation (a code read's) names no origin.
import { describe, expect, it } from 'vitest'
import type { SchemeClaim } from '../../scheme-claims.js'
import { createSchemeAnswerer } from '../scheme-answerer.js'
import type { ProtocolAsk, ProtocolAsker } from '../protocol-asker.js'

const CLAIM: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }
const MOUNTED = { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null }

function harness () {
  const asked: ProtocolAsk[] = []
  const asker: ProtocolAsker = {
    ask: async (ask) => { asked.push(ask); return ask.call.fn === 'canonical' ? { name: ask.call.name.toLowerCase(), refusal: null } : MOUNTED },
    reply: () => {},
    progress: () => {}
  }
  return { asked, answerer: createSchemeAnswerer({ asker, claimOf: (scheme) => scheme === CLAIM.scheme ? CLAIM : undefined, salt: 'ab'.repeat(32), served: () => undefined }) }
}

describe('the origin a mount names', () => {
  it('is the partition of the page, with the mount only, and the key is still the one the host holds the mount by', async () => {
    const { answerer, asked } = harness()
    await answerer.mount('fixproto', 'hello', 'https://hash.fixproto.orivon', undefined, undefined)
    const mount = asked.find((ask) => ask.call.fn === 'mount')
    expect(mount?.origin).toBe('https://hash.fixproto.orivon')
    expect(asked.filter((ask) => ask.call.fn === 'canonical').every((ask) => ask.origin === undefined)).toBe(true)
    expect(mount?.partition).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('is none for a code read\'s partition, which names its generation, and for a load with no partition', async () => {
    const { answerer, asked } = harness()
    await answerer.mount('fixproto', 'hello', 'code:app.example#2', undefined, undefined)
    await answerer.mount('fixproto', 'hello', undefined, undefined, undefined)
    expect(asked.every((ask) => ask.origin === undefined)).toBe(true)
  })

  it('says a load has no profile space on its mount, and a code read\'s or a page\'s mount does not say so', async () => {
    const { answerer, asked } = harness()
    await answerer.mount('fixproto', 'hello', undefined, undefined, undefined)
    await answerer.mount('fixproto', 'hello', 'code:app.example#2', undefined, undefined)
    await answerer.mount('fixproto', 'hello', 'https://hash.fixproto.orivon', undefined, undefined)
    const mounts = asked.filter((ask) => ask.call.fn === 'mount')
    expect(mounts.map((ask) => ask.unspaced)).toEqual([true, undefined, undefined])
    expect(asked.filter((ask) => ask.call.fn === 'canonical').every((ask) => ask.unspaced === undefined)).toBe(true)
  })
})
