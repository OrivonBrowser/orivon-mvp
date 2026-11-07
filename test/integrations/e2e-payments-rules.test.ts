// The Payments list of orivon://settings/integrations in the running shell: the facilitators in the person's order with a switch and a grip each
// (the built-in direct transfer first, the facilitator the spec describes last), moved by Alt+Down, and the rules for each payment type, all off to begin with. A rule the
// person turns on is kept in the profile, shown again after a relaunch, and refused by main when a page forges one it would not
// read back. A private window runs no payment: it lists no facilitator, says payments are not available there, and shows no rules. The sheet that ranks
// routes by these rules and this order is covered below the page, in src/main/payments/tests/payment-rules-services.test.ts.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-payments-rules.test.ts
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { builtIn, describeBuiltIns, namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answeringWith, questionGone, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

type Launch = Parameters<typeof launchShell>[0]

const DIRECT = 'Direct transfer (built in)'
const SECOND = 'Second payer'
const SECOND_ID = 'builtin:second-payer'
const DIRECT_ID = 'builtin:direct-transfer'
const FEE_WORDS = 'Type the most you will spend in fees, above zero, such as 5 or 2.50.'

async function launch (options: Launch = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const shell = await launchShell(options)
  await describeBuiltIns(shell.app, [builtIn(SECOND, 'payment', 'payment')])
  return shell
}

async function openPayments (app: ElectronApplication, chrome: Page): Promise<Page> {
  const page = await openIntegrations(app, chrome, '/type/payment')
  await page.waitForSelector('.payment-rules .rule-card')
  return page
}

const rulesFile = (dir: string): string => join(dir, 'payments', 'rules.json')
const rulesOnDisk = (dir: string): Record<string, unknown[]> => JSON.parse(readFileSync(rulesFile(dir), 'utf8')).rules
const row = (page: Page, name: string): Locator => page.locator('.irow', { hasText: name })
const card = (page: Page, title: string): Locator => page.locator('.rule-card', { has: page.locator('.rule-card-title', { hasText: title }) })
const line = (page: Page, title: string, text: string): Locator => card(page, title).locator('.rule-line', { hasText: text })
const switchOf = (page: Page, title: string, text: string): Locator => line(page, title, text).locator('.rule-head .switch')
const isOn = async (page: Page, title: string, text: string): Promise<boolean> => await line(page, title, text).locator('.rule-head input[type="checkbox"]').isChecked()
const diskHas = async (dir: string, type: string, kind: string): Promise<boolean> =>
  await waitFor(() => existsSync(rulesFile(dir)) && rulesOnDisk(dir)[type]?.some((rule) => (rule as { kind: string }).kind === kind) === true)

/** Runs `act`, which changes a rule, and returns once the page has drawn again: the rules section is replaced by every redraw. */
async function drawn (page: Page, act: () => Promise<void>): Promise<void> {
  await page.evaluate(() => { document.querySelector('.payment-rules')?.setAttribute('data-before', '') })
  await act()
  await page.waitForSelector('.payment-rules:not([data-before])')
}

const request = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)

/** The ids of the facilitators in the person's order: whatever else this build ships beside the direct transfer is in the list too. */
async function facilitatorIds (page: Page): Promise<string[]> {
  const listed = await request(page, { type: 'list' }) as { rows: Array<{ id: string, type: string }> }
  return listed.rows.filter((each) => each.type === 'payment').map((each) => each.id)
}

it('lists the facilitators with the direct transfer first, and moves one by the keyboard', async () => {
  const { app, chrome } = await launch()
  try {
    const page = await openPayments(app, chrome)
    expect(await page.locator('.nav-sub[aria-current="page"] .nav-label').textContent()).toBe('Payments')
    expect(await page.locator('.type-title').textContent()).toBe('Payments')
    const names = await namesUnder(page, 'Facilitators')
    expect(names[0]).toBe(DIRECT)
    expect(names.at(-1)).toBe(SECOND)
    expect(names.length).toBeGreaterThan(2)
    expect(await page.locator('.nav-sub', { hasText: 'Payments' }).locator('.nav-count').textContent()).toBe(String(names.length))
    expect(await page.locator('section.group', { has: page.locator('h3.group-head', { hasText: 'Facilitators' }) }).locator('.irow .row-pos').allTextContents()).toEqual(names.map((_, at) => String(at + 1)))
    expect(await row(page, DIRECT).locator('.row-origin').textContent()).toBe('Built in')
    expect(await row(page, DIRECT).locator('.switch input').getAttribute('aria-label')).toBe(`${DIRECT} is on`)
    expect(await row(page, DIRECT).locator('.default-badge, button:has-text("Make default")').count()).toBe(0)

    await row(page, DIRECT).locator('.drag-grip').focus()
    await page.keyboard.press('Alt+ArrowDown')
    const moved = [names[1] ?? '', DIRECT, ...names.slice(2)]
    expect(await waitFor(async () => (await namesUnder(page, 'Facilitators')).join() === moved.join())).toBe(true)
    await row(page, SECOND).locator('.switch').click()
    expect(await waitFor(async () => (await row(page, SECOND).locator('.switch input').getAttribute('aria-label')) === `${SECOND} is off`)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('shows every rule off, keeps the ones turned on in the profile, and shows them again after a relaunch', async () => {
  const first = await launch()
  let profile = ''
  try {
    const page = await openPayments(first.app, first.chrome)
    profile = profileDirOf(first.app) ?? ''
    expect(await page.locator('.rule-card .rule-card-title').allTextContents()).toEqual(['Ethereum payments', 'Bitcoin on-chain', 'Lightning'])
    for (const title of ['Ethereum payments', 'Bitcoin on-chain', 'Lightning']) {
      const boxes = card(page, title).locator('.rule-head input[type="checkbox"]')
      for (let at = 0; at < await boxes.count(); at++) expect(await boxes.nth(at).isChecked()).toBe(false)
    }
    expect(await card(page, 'Lightning').locator('.rule-line', { hasText: 'Prefer Lightning' }).count()).toBe(0)
    expect(await card(page, 'Ethereum payments').locator('.rule-line', { hasText: 'Prefer Lightning' }).count()).toBe(1)
    // No shielding facilitator is installed, so that rule cannot be turned on and says why.
    expect(await line(page, 'Ethereum payments', 'Always shield through').locator('.rule-note').textContent()).toBe('No shielding facilitator installed')
    expect(await line(page, 'Ethereum payments', 'Always shield through').locator('input[type="checkbox"]').isDisabled()).toBe(true)
    expect(existsSync(rulesFile(profile))).toBe(false)

    await switchOf(page, 'Ethereum payments', 'Never use custodial routes').click()
    expect(await diskHas(profile, 'ethereum', 'never-custodial')).toBe(true)
    expect(await waitFor(() => isOn(page, 'Ethereum payments', 'Never use custodial routes'))).toBe(true)
    expect(await line(page, 'Ethereum payments', 'Never use custodial routes').locator('input[type="checkbox"]').getAttribute('aria-label')).toBe('Never use custodial routes is on for Ethereum payments')
    expect(await isOn(page, 'Bitcoin on-chain', 'Never use custodial routes')).toBe(false)

    // The page always holds a second, hidden error banner (the kept list), so the rule's own banner is the one that is not it.
    // A fee limit is typed first, then turned on; an amount that is not above zero is said in words and the switch stays off.
    await card(page, 'Bitcoin on-chain').locator('.rule-limit').fill('0')
    await switchOf(page, 'Bitcoin on-chain', 'in fees').click()
    expect(await waitFor(async () => (await page.locator('.banner.error:not(.blocked)').textContent()) === FEE_WORDS)).toBe(true)
    expect(await isOn(page, 'Bitcoin on-chain', 'in fees')).toBe(false)
    await card(page, 'Ethereum payments').locator('.rule-limit').fill('4.50')
    await drawn(page, async () => { await switchOf(page, 'Ethereum payments', 'in fees').click() })
    expect(await diskHas(profile, 'ethereum', 'max-fee')).toBe(true)
    expect(rulesOnDisk(profile)['ethereum']).toContainEqual({ kind: 'max-fee', limit: '4.50', unit: 'USD' })
    expect(rulesOnDisk(profile)['bitcoin-onchain']).toEqual([])
    await drawn(page, async () => {
      await card(page, 'Ethereum payments').locator('.rule-limit').fill('6')
      await card(page, 'Ethereum payments').locator('.rule-limit').press('Enter')
    })
    expect(await waitFor(() => (rulesOnDisk(profile)['ethereum'] ?? []).some((rule) => (rule as { limit?: string }).limit === '6'))).toBe(true)

    // Only these facilitators starts from the ones that are on; the last one named cannot be taken away.
    const everyone = await facilitatorIds(page)
    expect(everyone[0]).toBe(DIRECT_ID)
    expect(everyone.at(-1)).toBe(SECOND_ID)
    await drawn(page, async () => { await switchOf(page, 'Lightning', 'Only these facilitators').click() })
    expect(await diskHas(profile, 'lightning', 'only-facilitators')).toBe(true)
    expect(rulesOnDisk(profile)['lightning']).toEqual([{ kind: 'only-facilitators', ids: everyone }])
    const chipOf = (name: string): Locator => line(page, 'Lightning', 'Only these facilitators').locator('.chip', { hasText: name })
    const named = [...everyone]
    for (const name of (await namesUnder(page, 'Facilitators')).slice(1).reverse()) {
      named.pop()
      await drawn(page, async () => { await chipOf(name).click() })
      expect(await waitFor(() => JSON.stringify(rulesOnDisk(profile)['lightning']) === JSON.stringify([{ kind: 'only-facilitators', ids: named }]))).toBe(true)
    }
    expect(named).toEqual([DIRECT_ID])
    await chipOf(DIRECT).click()
    expect(await waitFor(async () => (await page.locator('.banner.error:not(.blocked)').textContent()) === 'Keep at least one facilitator, or turn this rule off.')).toBe(true)
    expect(rulesOnDisk(profile)['lightning']).toEqual([{ kind: 'only-facilitators', ids: [DIRECT_ID] }])
    expect(mainOutput(first.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }

  const second = await launch({ reuseProfile: profile })
  try {
    const page = await openPayments(second.app, second.chrome)
    expect(await isOn(page, 'Ethereum payments', 'Never use custodial routes')).toBe(true)
    expect(await isOn(page, 'Ethereum payments', 'in fees')).toBe(true)
    expect(await card(page, 'Ethereum payments').locator('.rule-limit').inputValue()).toBe('6')
    expect(await isOn(page, 'Bitcoin on-chain', 'in fees')).toBe(false)
    expect(await isOn(page, 'Lightning', 'Only these facilitators')).toBe(true)
    const chips = line(page, 'Lightning', 'Only these facilitators').locator('.chip')
    expect(await chips.evaluateAll((all) => all.map((chip) => `${chip.textContent ?? ''}:${chip.getAttribute('aria-pressed') ?? ''}`)))
      .toEqual((await namesUnder(page, 'Facilitators')).map((name) => `${name}:${String(name === DIRECT)}`))

    // Turning a rule off removes it from the profile.
    await switchOf(page, 'Ethereum payments', 'Never use custodial routes').click()
    expect(await waitFor(() => !(rulesOnDisk(profile)['ethereum'] ?? []).some((rule) => (rule as { kind: string }).kind === 'never-custodial'))).toBe(true)
    expect(mainOutput(second.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(second.app)
  }
}, 3 * QA_TEST_TIMEOUT_MS)

it('refuses a rule a page forges, and keeps none of it', async () => {
  const { app, chrome } = await launch()
  try {
    const page = await openPayments(app, chrome)
    const profile = profileDirOf(app) ?? ''
    const set = async (body: object): Promise<unknown> => await request(page, { type: 'setPaymentRule', ...body })
    const invalid = { ok: false, reason: 'invalid-request' }
    expect(await set({ paymentType: 'ethereum', kind: 'max-fee', rule: { kind: 'max-fee', limit: '0', unit: 'USD' } })).toEqual(invalid)
    expect(await set({ paymentType: 'ethereum', kind: 'max-fee', rule: { kind: 'max-fee', limit: '1e9', unit: 'USD' } })).toEqual(invalid)
    expect(await set({ paymentType: 'ethereum', kind: 'only-facilitators', rule: { kind: 'only-facilitators', ids: ['builtin:nobody'] } })).toEqual(invalid)
    expect(await set({ paymentType: 'ethereum', kind: 'only-facilitators', rule: { kind: 'only-facilitators', ids: [] } })).toEqual(invalid)
    expect(await set({ paymentType: 'ethereum', kind: 'always-shield-through', rule: { kind: 'always-shield-through', protocol: 'railgun' } })).toEqual(invalid)
    expect(await set({ paymentType: 'ethereum', kind: 'never-custodial', rule: { kind: 'prefer-lightning' } })).toEqual(invalid)
    expect(await set({ paymentType: '__proto__', kind: 'never-custodial', rule: { kind: 'never-custodial' } })).toEqual(invalid)
    expect(await set({ paymentType: 'ethereum', kind: 'never-custodial' })).toEqual(invalid)
    expect(await request(page, { type: 'paymentRules' })).toEqual({ ok: true, rules: { ethereum: [], 'bitcoin-onchain': [], lightning: [] }, shielding: [] })
    expect(existsSync(rulesFile(profile))).toBe(false)
    expect(await set({ paymentType: 'ethereum', kind: 'never-custodial', rule: { kind: 'never-custodial', extra: 'ignored' } })).toEqual({ ok: true })
    expect(rulesOnDisk(profile)['ethereum']).toEqual([{ kind: 'never-custodial' }])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws a stored shield rule as on and lets it be cleared, and presses a chip when a named facilitator is gone', async () => {
  const stored = { version: 1, rules: { ethereum: [{ kind: 'only-facilitators', ids: [DIRECT_ID, 'builtin:gone'] }, { kind: 'always-shield-through', protocol: 'railgun' }], 'bitcoin-onchain': [], lightning: [] } }
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { mkdirSync(dirname(rulesFile(dir)), { recursive: true }); writeFileSync(rulesFile(dir), JSON.stringify(stored)) } })
  try {
    const page = await openPayments(app, chrome)
    const profile = profileDirOf(app) ?? ''
    const shield = line(page, 'Ethereum payments', 'Always shield through').locator('input[type="checkbox"]')
    expect(await shield.isChecked()).toBe(true)
    expect(await shield.isDisabled()).toBe(false)
    await drawn(page, async () => { await line(page, 'Ethereum payments', 'Only these facilitators').locator('.chip', { hasText: SECOND }).click() })
    expect(await waitFor(() => JSON.stringify(rulesOnDisk(profile)['ethereum']).includes(SECOND_ID))).toBe(true)
    expect(JSON.stringify(rulesOnDisk(profile)['ethereum'])).not.toContain('builtin:gone')
    await drawn(page, async () => { await switchOf(page, 'Ethereum payments', 'Always shield through').click() })
    expect(await waitFor(() => !JSON.stringify(rulesOnDisk(profile)['ethereum']).includes('always-shield-through'))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('treats every route as breaking a rule while the rules file is of a version it does not read, and moves it aside only through the question with two presses', async () => {
  const newer = JSON.stringify({ version: 2, rules: { ethereum: [{ kind: 'never-custodial' }] } })
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { mkdirSync(dirname(rulesFile(dir)), { recursive: true }); writeFileSync(rulesFile(dir), newer) } })
  try {
    const page = await openPayments(app, chrome)
    const profile = profileDirOf(app) ?? ''
    const copiesOf = (): string[] => readdirSync(dirname(rulesFile(profile))).filter((name) => name.startsWith('rules.json.corrupt'))
    await page.waitForSelector('.rule-file [data-key="rules-set-aside"]')
    expect(await page.locator('.rule-file').textContent()).toContain('not one this version reads')
    expect(copiesOf()).toHaveLength(1)
    // Nothing is written over the file while it is blocked, and no rule changes.
    expect(await request(page, { type: 'setPaymentRule', paymentType: 'ethereum', kind: 'max-fee', rule: { kind: 'max-fee', limit: '5', unit: 'USD' } })).toEqual({ ok: false, reason: 'not-saved' })
    expect(readFileSync(rulesFile(profile), 'utf8')).toBe(newer)
    // A question that is cancelled changes nothing.
    expect(await answeringWith(app, 'Cancel', request(page, { type: 'setAsidePaymentRules' }))).toEqual({ ok: false, reason: 'declined' })
    expect(readFileSync(rulesFile(profile), 'utf8')).toBe(newer)
    // The button of the question takes two presses, and then the file moves to its copy and the rules start empty.
    expect(await answeringWith(app, 'Set aside the rules file (press twice)', request(page, { type: 'setAsidePaymentRules' }))).toEqual({ ok: true })
    expect(existsSync(rulesFile(profile))).toBe(false)
    expect(copiesOf()).toHaveLength(1)
    expect(readFileSync(join(dirname(rulesFile(profile)), copiesOf()[0] as string), 'utf8')).toBe(newer)
    expect(await request(page, { type: 'paymentRules' })).toMatchObject({ ok: true, rules: { ethereum: [], 'bitcoin-onchain': [], lightning: [] }, unread: { whole: false, canSetAside: false, aside: copiesOf() } })
    expect(await request(page, { type: 'setPaymentRule', paymentType: 'ethereum', kind: 'never-custodial', rule: { kind: 'never-custodial' } })).toEqual({ ok: true })
    expect(rulesOnDisk(profile)['ethereum']).toEqual([{ kind: 'never-custodial' }])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('offers to set the rules file aside when it has a member beside its rules that this version does not know, which keeps every route breaking a rule until then', async () => {
  const beside = JSON.stringify({ version: 1, rules: { ethereum: [{ kind: 'never-custodial' }] }, everywhere: { kind: 'max-fee', limit: '1' } })
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { mkdirSync(dirname(rulesFile(dir)), { recursive: true }); writeFileSync(rulesFile(dir), beside) } })
  try {
    const page = await openPayments(app, chrome)
    const profile = profileDirOf(app) ?? ''
    const copiesOf = (): string[] => readdirSync(dirname(rulesFile(profile))).filter((name) => name.startsWith('rules.json.unreadable-'))
    await page.waitForSelector('.rule-file [data-key="rules-set-aside"]')
    expect(await page.locator('.rule-file').textContent()).toContain('holds something this version does not read')
    expect(await page.locator('.rule-card .rule-unread').count()).toBe(3)
    expect(await answeringWith(app, 'Cancel', request(page, { type: 'setAsidePaymentRules' }))).toEqual({ ok: false, reason: 'declined' })
    expect(readFileSync(rulesFile(profile), 'utf8')).toBe(beside)
    expect(await answeringWith(app, 'Set aside the rules file (press twice)', request(page, { type: 'setAsidePaymentRules' }))).toEqual({ ok: true })
    expect(existsSync(rulesFile(profile))).toBe(false)
    expect(copiesOf()).toHaveLength(1)
    expect(readFileSync(join(dirname(rulesFile(profile)), copiesOf()[0] as string), 'utf8')).toBe(beside)
    expect(await request(page, { type: 'paymentRules' })).toMatchObject({ ok: true, rules: { ethereum: [], 'bitcoin-onchain': [], lightning: [] }, unread: { whole: false, canSetAside: false, aside: copiesOf() } })
    expect(await request(page, { type: 'setPaymentRule', paymentType: 'ethereum', kind: 'never-custodial', rule: { kind: 'never-custodial' } })).toEqual({ ok: true })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('asks before a rule it cannot read is replaced, and leaves the file as it was when the answer is Keep', async () => {
  const kept = JSON.stringify({ version: 1, rules: { ethereum: { 'never-custodial': true }, 'bitcoin-onchain': [], lightning: [] } })
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { mkdirSync(dirname(rulesFile(dir)), { recursive: true }); writeFileSync(rulesFile(dir), kept) } })
  try {
    const page = await openPayments(app, chrome)
    const profile = profileDirOf(app) ?? ''
    expect(await card(page, 'Ethereum payments').locator('.rule-unread').textContent()).toMatch(/replaces an unread one of its kind.*Orivon asks you first/)
    const prefer = { type: 'setPaymentRule', paymentType: 'ethereum', kind: 'prefer-lightning', rule: { kind: 'prefer-lightning' } }
    expect(await answeringWith(app, 'Keep', request(page, prefer))).toEqual({ ok: false, reason: 'declined' })
    expect(readFileSync(rulesFile(profile), 'utf8')).toBe(kept)
    // The switch draws what is kept: a Keep turns it back off, and says nothing is wrong.
    await drawn(page, async () => {
      await answeringWith(app, 'Keep', (async () => {
        await switchOf(page, 'Ethereum payments', 'Prefer Lightning').click()
        await waitQuestion(app)
        await waitFor(async () => await questionGone(app))
      })())
    })
    expect(await isOn(page, 'Ethereum payments', 'Prefer Lightning')).toBe(false)
    expect(readFileSync(rulesFile(profile), 'utf8')).toBe(kept)
    expect(await answeringWith(app, 'Replace (press twice)', request(page, prefer))).toEqual({ ok: true })
    expect(rulesOnDisk(profile)['ethereum']).toEqual([{ kind: 'prefer-lightning' }])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('lists no facilitator in a private window, says payments are not available there, and sets no rule', async () => {
  const { app, chrome } = await launch({ args: ['--orivon-private'] })
  try {
    const page = await openIntegrations(app, chrome, '/type/payment')
    await page.waitForSelector('.payments-private')
    expect(await page.locator('.payments-private').textContent()).toBe('Payments are not available in a private window.')
    expect(await page.locator('.payment-rules').count()).toBe(0)
    expect(await page.locator('.irow').count()).toBe(0)
    expect(await page.locator('.empty-state', { hasText: 'Nothing here yet' }).count()).toBe(0)
    expect(await request(page, { type: 'setPaymentRule', paymentType: 'ethereum', kind: 'never-custodial', rule: { kind: 'never-custodial' } })).toEqual({ ok: false, reason: 'private-session' })
    expect(existsSync(rulesFile(profileDirOf(app) ?? ''))).toBe(false)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
