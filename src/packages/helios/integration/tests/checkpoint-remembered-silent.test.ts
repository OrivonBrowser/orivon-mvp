// A server found unreachable within the last hour may be back. Once two others name a root it is still heard for the short
// wait: what it says against them refuses the checkpoint, as it does from any other server (ADR-0121).
import { expect, it } from 'vitest'
import { slotTimestamp } from '../checkpoint.js'
import { bootstrapPath, fetchAgreedCheckpoint } from '../checkpoint-fetch.js'

const HONEST = 'https://honest.example'
const [B, C] = ['https://b.example', 'https://c.example']
const SLOT = 15_400_000
const TRUE_ROOT = `0x${'a'.repeat(64)}`
const FORGED_ROOT = `0x${'b'.repeat(64)}`

/** `B` and `C` name one forged root at once; the honest server answers the true one 50 ms later. */
async function get (url: string): Promise<unknown> {
  const honest = url.startsWith(HONEST)
  if (honest) await new Promise((resolve) => { setTimeout(resolve, 50) })
  const root = honest ? TRUE_ROOT : FORGED_ROOT
  if (url.endsWith(bootstrapPath(root))) return { data: { header: { beacon: { slot: String(SLOT) } } } }
  if (url.endsWith('/root')) return { data: { root } }
  return { finalized: true, data: { root, canonical: true, header: { message: { slot: String(SLOT) } } } }
}

it.each([
  ['with nothing remembered of it', []],
  ['remembered as unreachable', [HONEST]]
])('refuses a root the honest server contradicts, %s', async (_name, laggards) => {
  const outcome = await fetchAgreedCheckpoint(get, [HONEST, B!], HONEST, slotTimestamp(SLOT) + 3600, { rootOnly: [C!], bootstrapFallbacks: [B!], laggards: new Set(laggards) })
  expect(outcome).toMatchObject({ ok: false, problem: 'disagree' })
})

it('refuses a root it contradicts at the epoch\'s first slot, though its head is the one the others gave', async () => {
  const HEAD_ROOT = `0x${'e'.repeat(64)}`
  const sameHead = async (url: string): Promise<unknown> => url.endsWith('/finalized') ? { finalized: true, data: { root: HEAD_ROOT, canonical: true, header: { message: { slot: String(SLOT + 5) } } } } : await get(url)
  const outcome = await fetchAgreedCheckpoint(sameHead, [HONEST, B!], HONEST, slotTimestamp(SLOT) + 3600, { rootOnly: [C!], bootstrapFallbacks: [B!], laggards: new Set([HONEST]) })
  expect(outcome).toMatchObject({ ok: false, problem: 'disagree' })
})
