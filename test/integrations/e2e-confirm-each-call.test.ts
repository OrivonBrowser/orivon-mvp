// A group a standard marks "confirm each call" is put to the person, in the tab the call came from, before any integration is asked: the question is worded
// from the standard, a No sends the integration nothing, a Yes lets the call go on and is kept for that site, standard and address alone. The standard and the page
// that answers it are the fixture of test/apps/integrations/confirm-site/ (one group, `publish`, marked for `announce`, which names an address, and for `ping`,
// which names none; `listed` is in the group and not marked); each caller is a bare site of its own, granted the group.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-confirm-each-call.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerAndRead, noNativeDialogs, questionGone } from '../support/question-support.js'
import { delay } from '../support/smoke-helpers.mjs'
import { callConfirm, launchConfirm, reportedConfirmCalls } from './confirm-support.js'
import type { ConfirmRun } from './confirm-support.js'

let run: ConfirmRun

beforeAll(async () => {
  run = await launchConfirm()
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const DENIED = { ok: false, code: 'denied', reason: null }

it('[app:confirm-each-call-asks-before-the-integration] a call of a marked function asks the person, worded from the standard, before the integration is asked, and Allow lets that one call go on', async () => {
  await run.reset()
  const caller = await run.site('confirm-asker')

  const call = callConfirm(caller.site, caller.view, 'announce', ['folder-one'])
  const said = await answerAndRead(run.app, 'Allow')
  expect(said.title).toBe('Allow this?')
  expect(said.message).toContain('Publish a folder to the fixture network')
  expect(said.detail).toContain('that this computer announced a folder')
  expect(said.facts).toEqual(['Standard: Confirmed publishing', 'Address: folder-one', 'What the integration learns: the folders the site announces'])
  expect(said.buttons).toEqual(['Not now', 'Allow'])
  expect(await call).toEqual({ ok: true, value: true })
  expect(await run.asked(), 'the integration heard the call only once the person had allowed it').toEqual(['announce folder-one'])

  expect(await callConfirm(caller.site, caller.view, 'listed', []), 'a function of the group the mark does not list is answered with no question').toEqual({ ok: true, value: [] })
  expect(await questionGone(run.app)).toBe(true)
  expect(await noNativeDialogs(run.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:confirm-each-call-no-sends-nothing] a No refuses the call denied, the integration hears nothing of it, and the next call asks again', async () => {
  await run.reset()
  const caller = await run.site('confirm-refused')

  const first = callConfirm(caller.site, caller.view, 'announce', ['folder-two'])
  await answerAndRead(run.app, 'Not now')
  expect(await first).toEqual(DENIED)
  expect(await run.asked(), 'nothing reached the integration').toEqual([])

  const again = callConfirm(caller.site, caller.view, 'announce', ['folder-two'])
  await answerAndRead(run.app, 'Allow')
  expect(await again, 'a No is not kept: the same call asks again').toEqual({ ok: true, value: true })
  expect(await run.asked()).toEqual(['announce folder-two'])
}, QA_TEST_TIMEOUT_MS)

it('[app:confirm-each-call-yes-is-kept-per-site-address] a yes is kept for the site and the address, so only another address, another site or a call that names no address asks', async () => {
  await run.reset()
  const caller = await run.site('confirm-keeps')

  const first = callConfirm(caller.site, caller.view, 'announce', ['folder-three'])
  await answerAndRead(run.app, 'Allow')
  expect(await first).toEqual({ ok: true, value: true })

  expect(await callConfirm(caller.site, caller.view, 'announce', ['folder-three']), 'the same site naming the same address is not asked again').toEqual({ ok: true, value: true })
  await delay(300)
  expect(await questionGone(run.app)).toBe(true)

  const other = callConfirm(caller.site, caller.view, 'announce', ['folder-four'])
  expect((await answerAndRead(run.app, 'Allow')).facts[1], 'another address asks').toBe('Address: folder-four')
  expect(await other).toEqual({ ok: true, value: true })

  const stranger = await run.site('confirm-stranger')
  const alien = callConfirm(stranger.site, stranger.view, 'announce', ['folder-three'])
  expect((await answerAndRead(run.app, 'Allow')).facts[1], 'another site asks for the same address').toBe('Address: folder-three')
  expect(await alien).toEqual({ ok: true, value: true })

  for (let ping = 0; ping < 2; ping++) {
    const pinged = callConfirm(caller.site, caller.view, 'ping', [])
    expect((await answerAndRead(run.app, 'Allow')).facts, 'a call that names no address asks every time').toEqual(['Standard: Confirmed publishing', 'What the integration learns: the folders the site announces'])
    expect(await pinged).toEqual({ ok: true, value: true })
  }
  expect(await run.asked(), 'every call the person let through, the kept yes included, reached the integration').toEqual(['announce folder-three', 'announce folder-three', 'announce folder-four', 'announce folder-three', 'ping', 'ping'])
}, QA_TEST_TIMEOUT_MS)

it('orivon://report counts how the questions ended: an Allow, the yes it kept and a Not now, as whole counts that name neither the standard\'s own text, the site nor the address', async () => {
  await run.reset()
  const before = await reportedConfirmCalls(run)
  const caller = await run.site('confirm-reports')

  const allowed = callConfirm(caller.site, caller.view, 'announce', ['folder-report'])
  await answerAndRead(run.app, 'Allow')
  expect(await allowed).toEqual({ ok: true, value: true })
  expect(await callConfirm(caller.site, caller.view, 'announce', ['folder-report']), 'the kept yes lets the same call through unasked').toEqual({ ok: true, value: true })
  const refused = callConfirm(caller.site, caller.view, 'announce', ['folder-report-two'])
  await answerAndRead(run.app, 'Not now')
  expect(await refused).toEqual(DENIED)

  const after = await reportedConfirmCalls(run)
  // The standard of this site is one an integration installed (its code names a definer), so its code and its group reach the report as `other` and `other`, both, and nothing else of it.
  const row = (counts: readonly { code: string, group: string }[]): Record<string, unknown> | undefined => counts.find((entry) => entry.code === 'other' && entry.group === 'other') as Record<string, unknown> | undefined
  const gained = (field: string): number => Number(row(after)?.[field] ?? 0) - Number(row(before)?.[field] ?? 0)
  expect([gained('allowed'), gained('remembered'), gained('by-mode'), gained('declined')]).toEqual([1, 1, 0, 1])
  expect(after.filter((entry) => entry.code !== 'other'), 'no row names the installed standard').toEqual(before.filter((entry) => entry.code !== 'other'))
  expect(Object.keys(row(after) ?? {})).toEqual(['code', 'group', 'allowed', 'remembered', 'by-mode', 'declined'])
  expect(JSON.stringify(after)).not.toMatch(/confirm|publish|folder|announce|127\.0\.0\.1|\.eth/i)
}, QA_TEST_TIMEOUT_MS)
