// A stream that crosses an integration which is itself a caller. The fixture of test/apps/integrations/stream-site/ has a page, `pipe`, that
// answers PIPE_0_1 by reading the stream STREAM_0_1 gives and streaming each number times ten: asking inside the call it answers
// (`context.use`) or on its own behalf (`orivonIntegration.use`), it gets its CodeStream at once and reads it with `for await`, in the
// document of its host. A page that asks `pipe` reads the numbers in order and then the final value; leaving its loop reaches the page that
// answers the source, two hops away, through the channel of each host.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-stream-integration.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { PIPE_CODE, STREAM_CODE, cancelRun, ended, launchStreams, nodeWhen, runWhen, startRun, unhandled, watchUnhandled } from './stream-support.js'
import type { StreamRun } from './stream-support.js'

let run: StreamRun
let asker: Awaited<ReturnType<StreamRun['consumer']>>

beforeAll(async () => {
  run = await launchStreams()
  asker = await run.consumer('pipe-asker', [PIPE_CODE, STREAM_CODE])
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const ask = async (key: string, fn: string, args: readonly unknown[], options: Parameters<typeof startRun>[6] = {}): ReturnType<typeof startRun> =>
  await startRun(asker.site, asker.view, key, PIPE_CODE, fn, args, options)

it('[app:use-stream-through-an-integration] an integration that asks for a stream, inside the call it answers or on its own behalf, reads it with for await in its host document and streams what it read, and the page that asked reads the numbers in order and then the final value', async () => {
  await run.reset()
  await watchUnhandled(asker.site, asker.view)

  const shape = await ask('inside', 'pipe', [4, 20], { watchResult: true })
  expect(shape).toEqual({ promise: false, iterable: true, sealed: true })
  const inside = await runWhen(asker.site, asker.view, 'inside', (seen) => ended(seen) && seen.result !== 'pending')
  expect(inside.items).toEqual([0, 10, 20, 30])
  expect(inside.loop).toBe('done')
  expect(inside.result).toEqual({ ok: true, value: { sent: 4 } })

  await ask('own', 'pipeOwn', [3, 20], { watchResult: true })
  const own = await runWhen(asker.site, asker.view, 'own', (seen) => ended(seen) && seen.result !== 'pending')
  expect(own.items).toEqual([0, 10, 20])
  expect(own.result).toEqual({ ok: true, value: { sent: 3 } })

  const pipe = await nodeWhen(run, 'pipe', (state) => state.left.length === 2)
  expect(pipe.started).toEqual(['pipe', 'pipeOwn'])
  expect((await nodeWhen(run, 'a', (state) => state.left.length === 2)).started).toEqual(['trickle', 'trickle'])
  expect(await unhandled(asker.site, asker.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:use-stream-cancel-crosses-an-integration] leaving the loop of a stream that crosses an integration ends the integration\'s own stream and reaches the page that answers the source', async () => {
  await run.reset()
  await watchUnhandled(asker.site, asker.view)

  await ask('early', 'pipe', [1000, 100], { leaveAfter: 2, watchResult: true })
  const early = await runWhen(asker.site, asker.view, 'early', (seen) => ended(seen) && seen.result !== 'pending')
  expect(early.items).toEqual([0, 10])
  expect(early.loop).toBe('left')
  expect(early.result).toEqual({ ok: false, code: 'closed' })

  expect((await nodeWhen(run, 'pipe', (state) => state.cancelled.includes('pipe') && state.left.includes('pipe'))).cancelled).toEqual(['pipe'])
  const source = await nodeWhen(run, 'a', (state) => state.cancelled.includes('trickle') && state.left.includes('trickle'))
  expect(source.started, 'the source was read once, for the one stream').toEqual(['trickle'])

  await ask('explicit', 'pipeOwn', [1000, 100])
  await runWhen(asker.site, asker.view, 'explicit', (seen) => seen.items.length >= 2)
  await cancelRun(asker.site, asker.view, 'explicit')
  expect((await runWhen(asker.site, asker.view, 'explicit', ended)).loop, 'the loop ends with no error').toBe('done')
  await nodeWhen(run, 'pipe', (state) => state.cancelled.includes('pipeOwn') && state.left.includes('pipeOwn'))
  await nodeWhen(run, 'a', (state) => state.cancelled.filter((fn) => fn === 'trickle').length === 2 && state.left.filter((fn) => fn === 'trickle').length === 2)
  expect(await unhandled(asker.site, asker.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
