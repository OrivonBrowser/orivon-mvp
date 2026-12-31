// The feeds an earlier version of the browser made are carried into the Swarm node's page, from a profile that version left, in the real shell against a stand-in for the Swarm node. The profile holds a
// credential file with the feeds of two sites sealed in it (one the browser knows, one it does not), made here as that version made it. When the node's page starts, the node's page is lent the known site's
// feeds once, each under the id the site's calls carry now: the same label answers the same feed (owner, topic and manifest unchanged, nothing posted to the node), the next update goes to the index after the
// last one written, and the page holds them only sealed. The browser removes the earlier records of that site and keeps the other site's, and says the move is done.
//
// A second leg is a site that holds nothing but a code grant to publish to Swarm (it is no kept app and nothing has registered it when the node's page starts): the browser names it by that grant, and its earlier
// feed is carried as well.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-feed-carried.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFakeKeyring } from '../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../main/keyring/credential-vault.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { devGrant, grantRequest, manifestOf } from '../../../../test/support/web3sites-kept-support.js'
import { grantCode, openSite, useAnswersOnce, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'
import { BATCH, closeKeeping, GRANTS_NEW as GRANTS, startPageWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { World } from '../../../../test/integrations/swarm-publish-support.js'
import { FEED_CARRY_STATE, FEED_RECORDS_FILE } from '../integration/declaration.js'
import { createFeedKeys } from '../publisher/feed-keys.js'
import { callerHash } from '../publisher/feed-limits.js'
import { restartNodePage } from './swarm-node-page.test-helpers.js'
import { callGated, feedStorageOf, updateAtOn } from './swarm-feed.test-helpers.js'

const FEEDS = 'SWARM_0_2'
const UPLOADS = 'SWARM_0_4'
const STRANGER = 'https://stranger.example'
const MANIFEST = 'aa'.repeat(32)
const REFERENCE = 'cd'.repeat(32)
const LABELS = ['main', 'blog']
/** The last index the earlier version wrote on `main`: the next update goes to the one after it. */
const LAST_WRITTEN = 4n

let world: World
let site: AppServer | undefined
const servers: AppServer[] = []

beforeAll(async () => { world = await startPageWorld() }, 120_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await world.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A credential file of an earlier version in `profile`: for each principal its feeds (a key, a topic, the manifest posted and the index written) and the count of its writes in a day. */
async function earlierFile (profile: string, principals: readonly string[]): Promise<Map<string, { owner: string, topic: string }>> {
  const vault = createCredentialVault({ path: join(profile, FEED_RECORDS_FILE), storage: createFakeKeyring() })
  const feeds = createFeedKeys(vault)
  const made = new Map<string, { owner: string, topic: string }>()
  for (const principal of principals) {
    for (const label of LABELS) {
      const key = await feeds.create(principal, label)
      expect(key.state).toBe('ok')
      expect(await feeds.setManifest(principal, label, MANIFEST)).toBe(true)
      expect(await feeds.advance(principal, label, LAST_WRITTEN)).toBe(true)
      if (key.state === 'ok') made.set(`${principal} ${label}`, { owner: key.record.owner, topic: key.record.topic })
    }
    expect(await feeds.stamp(principal, BATCH, Date.now())).toBe('ok')
  }
  return made
}

/** Starts the node's page with the sites the browser knows now, and waits for the browser's word that the move is done: the page's first start of the run may have come before the spec named the site. */
async function carriedInto (app: ElectronApplication, profile: string): Promise<void> {
  await restartNodePage(app)
  const state = (): unknown => existsSync(join(profile, FEED_CARRY_STATE)) ? JSON.parse(readFileSync(join(profile, FEED_CARRY_STATE), 'utf8')) : undefined
  expect(await waitFor(() => (state() as { state?: string } | undefined)?.state === 'done', 60_000), 'the browser says the feeds were moved').toBe(true)
}

/** The records of `principal` the earlier file holds now, read afresh. */
const recordsOf = (profile: string, principal: string): string[] => createCredentialVault({ path: join(profile, FEED_RECORDS_FILE), storage: createFakeKeyring() }).ids().filter((id) => id.includes(callerHash(principal)))

it('[app:swarm-code-earlier-feeds-are-carried] carries the feeds an earlier version made for a site into the Swarm node\'s page when the browser starts: the same label answers the same feed, the next update goes to the next index, the page holds them sealed, and the earlier records of that site go and another principal\'s stay', async () => {
  // A first run only makes the site one the browser keeps (a permission that lasts is what lists it), and closes with the profile kept.
  const first = await launchShell({ env: world.env })
  let profile = ''
  try {
    expect(await verifierListening(first.app)).toBe(true)
    const opened = await openSite(first.app, first.chrome, 'swarm-carry', GRANTS)
    site = opened.site
    servers.push(site)
    await devGrant(first.app, grantRequest(site.origin, manifestOf('app.orivon.swarm.carry', 'Carry site')))
  } finally {
    profile = await closeKeeping(first)
  }
  const origin = (site as AppServer).origin
  // The profile as the earlier version left it: the site's feeds and a principal's the browser does not know, in the one credential file, and no sign that a move was made.
  const earlier = await earlierFile(profile, [origin, STRANGER])
  expect(existsSync(join(profile, FEED_CARRY_STATE))).toBe(false)
  expect(recordsOf(profile, origin)).toHaveLength(3)
  expect(recordsOf(profile, STRANGER)).toHaveLength(3)
  const main = earlier.get(`${origin} main`) as { owner: string, topic: string }
  const blog = earlier.get(`${origin} blog`) as { owner: string, topic: string }

  const second = await launchShell({ reuseProfile: profile, env: world.env })
  try {
    expect(await verifierListening(second.app)).toBe(true)
    await stubNativeDialogs(second.app)
    await registerBareSite(second.app, origin, 'swarm-carry')
    for (const { code, groups } of GRANTS) await grantCode(second.app, origin, code, groups)
    await carriedInto(second.app, profile)
    const view = await visit(second.app, second.chrome, `${origin}/`)
    expect(await useAnswersOnce(site as AppServer, view, UPLOADS, ['publish'])).toBe(true)

    // The page answers for the feeds the earlier version made: owner, topic and manifest as they were, sealed in the page now, and nothing posted to the node to make them. Each is asked about at the gate first, as every feed creation is.
    const asked = async (label: string): Promise<StepOutcome> => {
      const made = await callGated(second.app, site as AppServer, view, FEEDS, 'feedCreate', [label], 'Allow')
      expect(made.asked, `${label} is asked about`).toBe(true)
      return made.outcome
    }
    expect(await asked('main')).toEqual({ ok: true, value: { ...main, manifest: MANIFEST, sealed: true } })
    expect(await asked('blog')).toEqual({ ok: true, value: { ...blog, manifest: MANIFEST, sealed: true } })
    expect(world.node.posts('/feeds')).toHaveLength(0)

    // The next update goes to the index after the last one written, signed by the same key: the chunk verifies for the owner, and the network was not asked where the feed ends.
    const written = await callGated(second.app, site as AppServer, view, FEEDS, 'feedUpdate', ['main', REFERENCE], 'Allow')
    expect(written).toMatchObject({ asked: true, outcome: { ok: true, value: { owner: main.owner, index: Number(LAST_WRITTEN) + 1 } } })
    expect(await updateAtOn(world.node, main.owner, main.topic, LAST_WRITTEN + 1n)).toEqual({ reference: REFERENCE })
    expect(world.node.seen.filter((each) => each.method === 'GET' && (each.path.startsWith('/chunks/') || each.path.startsWith('/feeds/')))).toEqual([])

    // The page holds the two feeds and the count of the site's writes, and only sealed; the stranger's were not carried, as the browser does not know whose they are.
    expect(await feedStorageOf(second.app, world.node)).toMatchObject({ feeds: 2, counts: 1, unsealed: 0, sentToNode: 0 })

    // The move is done: the site's records are gone from the earlier file, the other principal's stay where they were (with the file), and the browser wrote that it is done.
    expect(recordsOf(profile, origin)).toEqual([])
    expect(recordsOf(profile, STRANGER)).toHaveLength(3)
    expect(existsSync(join(profile, FEED_RECORDS_FILE))).toBe(true)
    expect(JSON.parse(readFileSync(join(profile, FEED_CARRY_STATE), 'utf8'))).toEqual({ state: 'done' })
    expect(await noNativeDialogs(second.app)).toEqual([])
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:swarm-code-earlier-feeds-are-carried] carries the earlier feed of a site that holds nothing but a code grant to publish to Swarm: it is named by that grant alone, answers the same feed, and its next update goes to the next index', async () => {
  // A first run only makes the profile an earlier version left, with the feeds of a site that is no kept app and has no permission of its own.
  const first = await launchShell({ env: world.env })
  const profile = await closeKeeping(first)
  const held = await startAppServer()
  servers.push(held)
  const origin = held.origin
  const earlier = await earlierFile(profile, [origin])
  expect(existsSync(join(profile, FEED_CARRY_STATE))).toBe(false)
  expect(recordsOf(profile, origin)).toHaveLength(3)
  const main = earlier.get(`${origin} main`) as { owner: string, topic: string }

  const second = await launchShell({ reuseProfile: profile, env: world.env })
  try {
    expect(await verifierListening(second.app)).toBe(true)
    await stubNativeDialogs(second.app)
    // The site holds its code grants and nothing else: it is not registered and holds no permission, so no kept app and no registered origin names it. (A plain-http origin's grants are held for the run and never
    // written, which the list of the sites its grants name does not care about: it reads what is held and what is stored.)
    for (const { code, groups } of GRANTS) expect(await grantCode(second.app, origin, code, groups)).toHaveLength(groups.length)
    // The page is lent the feeds as it starts: the carry is done before anything registers the site.
    await carriedInto(second.app, profile)
    // Only a tab that carries `window.orivon` needs the site registered.
    await registerBareSite(second.app, origin, 'swarm-carry-grants')
    const view = await visit(second.app, second.chrome, `${origin}/`)
    expect(await useAnswersOnce(held, view, UPLOADS, ['publish'])).toBe(true)

    const seenBefore = world.node.seen.length
    const made = await callGated(second.app, held, view, FEEDS, 'feedCreate', ['main'], 'Allow')
    expect(made).toMatchObject({ asked: true, outcome: { ok: true, value: { ...main, manifest: MANIFEST, sealed: true } } })
    const written = await callGated(second.app, held, view, FEEDS, 'feedUpdate', ['main', REFERENCE], 'Allow')
    expect(written).toMatchObject({ asked: true, outcome: { ok: true, value: { owner: main.owner, index: Number(LAST_WRITTEN) + 1 } } })
    expect(await updateAtOn(world.node, main.owner, main.topic, LAST_WRITTEN + 1n)).toEqual({ reference: REFERENCE })
    expect(world.node.seen.slice(seenBefore).filter((each) => each.method === 'GET' && (each.path.startsWith('/chunks/') || each.path.startsWith('/feeds/')))).toEqual([])
    expect(await feedStorageOf(second.app, world.node)).toMatchObject({ feeds: 2, counts: 1, unsealed: 0, sentToNode: 0 })
    expect(recordsOf(profile, origin)).toEqual([])
    expect(JSON.parse(readFileSync(join(profile, FEED_CARRY_STATE), 'utf8'))).toEqual({ state: 'done' })
    expect(await noNativeDialogs(second.app)).toEqual([])
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 3)
