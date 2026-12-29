// The person turns each group of a code on or off in an integration's entry. The scribe of test/apps/integrations/notes-site/ may use a code
// with a group that reads and a group that writes; the entry lists both as the site-info popup lists a site's, with the words, the code and
// a switch named as the popup names it (a risk chip only for a high or severe group). Turning
// the group that writes off takes it from the scribe's record and from the browser: the scribe's next call is refused and never reaches the
// page that answers, a call already open on a handle the scribe kept is refused too, and the group that reads still answers. Turning it on
// again gives the scribe the function on its next call, with no restart.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-entry-use-groups.test.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, profileDirOf } from '../support/launch-electron.mjs'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { NOTES_CODE } from '../apps/integrations/notes-site/site.mjs'
import { SCRIBE, SCRIBE_ID, launchNotes } from './notes-support.js'
import type { NotesRun } from './notes-support.js'

let run: NotesRun

beforeAll(async () => { run = await launchNotes() }, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const NOT_OFFERED = { ok: false, code: 'not-offered' }
const DENIED = { ok: false, code: 'denied' }

/** The groups of the notes code the scribe's record holds, read from the file the browser keeps it in. */
const recordOf = (): string[] => {
  const file = JSON.parse(readFileSync(join(profileDirOf(run.app) ?? '', 'integrations', 'grants.json'), 'utf8')) as { grants: Array<{ principal: string, uses: Array<{ code: string, groups: string[] }> }> }
  return file.grants.find((grant) => grant.principal === SCRIBE)?.uses.find((use) => use.code === NOTES_CODE)?.groups ?? []
}

interface Line { readonly words: string, readonly what: string, readonly meta: string, readonly risk: string, readonly switch: boolean, readonly on: boolean, readonly label: string }

/** What the entry draws for each group of the code: the popup's words for the row, what the standard says it lets the integration do, the code and who answers it, the risk chip, and whether the person has a switch, where it stands and what it is called. */
const linesOf = async (page: Page): Promise<Line[]> => await page.locator('#section-uses .use-row').evaluateAll((items) => items.map((item) => {
  const toggle = item.querySelector('.switch')
  return {
    words: item.querySelector('.use-words')?.textContent ?? '',
    what: item.getAttribute('title') ?? '',
    meta: item.querySelector('.use-meta')?.textContent ?? '',
    risk: item.querySelector('.risk-chip')?.textContent ?? '',
    switch: toggle !== null,
    on: toggle?.getAttribute('aria-checked') === 'true',
    label: toggle?.getAttribute('aria-label') ?? ''
  }
}))

const switchOf = (page: Page, words: string): ReturnType<Page['locator']> => page.locator('#section-uses .use-row', { hasText: words }).locator('.switch')

it('[app:integration-entry-turns-a-code-group-on-or-off] the entry lists the groups of a code with their words and risk, and a group turned off is refused at the next call and in a session already open, and turned on is answered at the next call', async () => {
  await run.reset()
  const page = await openIntegrations(run.app, run.chrome, entryPath(SCRIBE_ID))
  await page.waitForSelector('#section-uses .use-row')

  expect(await linesOf(page), 'each group of the code, in the standard\'s order, a switch on each, both on as the install left them, and no risk chip on a low or a medium group').toEqual([
    { words: 'Notes (read)', what: 'Read your notes', meta: `${NOTES_CODE} · Notes node`, risk: '', switch: true, on: true, label: `Notes (read), ${NOTES_CODE}` },
    { words: 'Notes (write)', what: 'Add to your notes', meta: `${NOTES_CODE} · Notes node`, risk: '', switch: true, on: true, label: `Notes (write), ${NOTES_CODE}` }
  ])
  expect(recordOf()).toEqual(['read', 'write'])
  expect(await run.call('add')).toEqual({ ok: true, value: 1 })

  // Off: the record and the browser lose that group alone.
  await switchOf(page, 'Notes (write)').click()
  expect(await waitFor(() => recordOf().join() === 'read')).toBe(true)
  expect(await run.call('add'), 'the next call of the group is refused by the browser').toEqual(NOT_OFFERED)
  expect(await run.call('list'), 'and the other group of the code still answers').toEqual({ ok: true, value: 1 })
  expect(await run.asked(), 'the page that answers was asked the first add and the list, never the refused add').toEqual(['add', 'list'])
  expect(await waitFor(async () => (await linesOf(page)).map((line) => line.on).join() === 'true,false')).toBe(true)
  // The page reads it back from the browser, not from the press: a page drawn afresh shows the group off, with its switch still there to turn it on.
  const again = await openIntegrations(run.app, run.chrome, entryPath(SCRIBE_ID))
  await again.waitForSelector('#section-uses .use-row')
  expect((await linesOf(again)).map((line) => [line.words, line.switch, line.on])).toEqual([['Notes (read)', true, true], ['Notes (write)', true, false]])

  // On: the function is there at the scribe's next call, with no restart.
  await switchOf(page, 'Notes (write)').click()
  expect(await waitFor(() => recordOf().join() === 'read,write')).toBe(true)
  expect(await run.call('add')).toEqual({ ok: true, value: 2 })

  // A handle the scribe kept while the group was on: turning it off refuses the call that handle makes next.
  expect(await run.hold()).toEqual(['add', 'list'])
  expect(await run.held('add')).toEqual({ ok: true, value: 3 })
  await switchOf(page, 'Notes (write)').click()
  expect(await waitFor(() => recordOf().join() === 'read')).toBe(true)
  expect(await run.held('add'), 'a session already open is refused too').toEqual(DENIED)
  expect(await run.held('list'), 'while the group left on answers on the same handle').toEqual({ ok: true, value: 3 })
  expect(await run.asked(), 'and the refused call never reached the page that answers').toEqual(['add', 'list', 'add', 'add', 'list'])
}, 240_000)
