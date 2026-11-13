// What the specs about a namespace that is claimed in the run but not mapped use: installing and removing the fixture name
// resolver through the install test hook, the words of the sheet over a tab, and the server that stands for the resolver a name
// that nothing maps would be asked of.
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { expect } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { answerQuestion, readQuestion, waitQuestion } from '../support/question-support.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { FIXTURE_NAMESPACE } from '../apps/integrations/fixturens-resolver/site.mjs'

export const SITE = 'fixturens-resolver.eth'
export const ORIGIN = `https://${SITE}`
export const NAME = 'site.fixturens'
/** The sentence the sheet over a held name says. */
export const RESTART_WORDS = `Restart Orivon to open ${FIXTURE_NAMESPACE} names.`

interface Hook {
  readonly outcomes: Array<{ outcome: string, restartFor?: readonly string[] }>
  readonly removals: Array<{ ok: boolean, reason?: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], removals: [...hook.removals] } as Hook
  })
}

/** The panel once it shows the question that begins `start`; the one before it may still be going. */
async function questionStarting (app: ElectronApplication, start: string): Promise<Page> {
  let found: Page | undefined
  const ok = await waitFor(async () => {
    let page: Page
    try {
      page = await waitQuestion(app, 3_000)
    } catch {
      return false
    }
    if (!(await readQuestion(page)).message.startsWith(start)) return false
    found = page
    return true
  }, 60_000)
  expect(ok).toBe(true)
  return found as Page
}

/** Installs the fixture resolver from its site, adds it at the question, and answers the restart question with Later. Returns the namespaces it offered the restart for. */
export async function installResolver (app: ElectronApplication, expectedOutcomes: number): Promise<readonly string[]> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `${ORIGIN}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  const restart = await questionStarting(app, 'Restart Orivon')
  await restart.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Later')
  expect(await waitFor(async () => (await hookState(app)).outcomes.length === expectedOutcomes, 90_000)).toBe(true)
  const added = (await hookState(app)).outcomes[expectedOutcomes - 1]
  expect(added?.outcome).toBe('installed')
  return added?.restartFor ?? []
}

/** Installs the fixture resolver from its site into a launch that already maps its namespace: the one question, and no restart. Returns how the install came out, as `outcome restartFor=[...]`. */
export async function installResolverMappedAtLaunch (app: ElectronApplication): Promise<string> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `${ORIGIN}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  let outcome = ''
  const done = await waitFor(async () => {
    const outcomes = (await hookState(app)).outcomes
    if (outcomes.length === 0) return false
    outcome = `${outcomes[0]!.outcome} restartFor=${JSON.stringify(outcomes[0]!.restartFor ?? [])}`
    return true
  }, 90_000)
  return done ? outcome : 'no outcome'
}

/** Removes the fixture resolver. */
export async function removeResolver (app: ElectronApplication, expectedRemovals: number): Promise<void> {
  await app.evaluate((_, id) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(id as string)
  }, `${ORIGIN}#fixturens`)
  expect(await waitFor(async () => (await hookState(app)).removals.length === expectedRemovals, 30_000)).toBe(true)
  expect((await hookState(app)).removals[expectedRemovals - 1]?.ok).toBe(true)
}

/** The words on the sheet over the tab, or empty while there is none. */
export async function sheetWords (app: ElectronApplication): Promise<string> {
  const overlay = app.windows().find((w) => w.url().includes('overlay=load-error') && !w.isClosed())
  return (await overlay?.locator('.load-error').innerText().catch(() => '')) ?? ''
}

/** Whether the sheet over the tab shows the words of a failed load, and once it does, what it says. */
export async function sheetOnceShown (app: ElectronApplication, timeoutMs = 60_000, until: (text: string) => boolean = () => true): Promise<string> {
  let text = ''
  expect(await waitFor(async () => {
    if (!(await popoverShown(app, 'overlay=load-error'))) return false
    text = await sheetWords(app)
    return text !== '' && until(text)
  }, timeoutMs), `the sheet over the tab never said what was wanted (last read: ${text})`).toBe(true)
  return text
}

/** A server standing for whatever resolves a name that nothing mapped (this computer's resolver answers every unknown name with the loopback address): every connection made to it counts as a name that was looked up and dialled. */
export interface Resolved {
  readonly port: number
  connections: () => number
  close: () => Promise<void>
}

export async function resolvedServer (): Promise<Resolved> {
  const sockets = new Set<Socket>()
  let count = 0
  const server: Server = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>reached-by-resolving-the-name</title>') })
  server.on('connection', (socket) => { count += 1; sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => { sockets.delete(socket) }) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => count,
    close: async () => { for (const socket of sockets) socket.destroy(); await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) }
  }
}

/** The launch argument that sends every name under the fixture namespace to `resolved`, standing for the resolver that would otherwise be asked. */
export const resolverRulesFor = (resolved: Resolved): string => `--host-resolver-rules=MAP *.fixturens 127.0.0.1:${String(resolved.port)}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`
