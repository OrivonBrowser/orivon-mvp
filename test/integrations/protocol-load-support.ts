// What the specs that load a name of the fixture protocol (`fixproto://`) in the real shell share: a profile that has added the protocol the way a person
// does, over the rig, and a way to reach the protocol's own page, which is where a spec changes what the protocol answers mid-run.
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'
import { outcome, startInstall } from './install-seam-support.js'
import { NAME_A, ORIGIN_A, SITE_A } from './protocol-support.js'

/**
 * Runs `run` over a shell that has added the fixture protocol from a site of the rig, `slowMs` being how long the protocol takes over the name `slow`, and closes the shell and the rig
 * afterwards. The protocol is added through the install question, so every later load is a real one.
 */
export async function withFixtureProtocol (slowMs: number, run: (app: ElectronApplication, chrome: Page) => Promise<void>): Promise<void> {
  const rig = await startRig({ a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A, slowMs })) }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: { [SITE_A]: 'a' }, owners: ownedByPublisher(SITE_A) })
    const chrome = findChrome(app) as Page
    await stubNativeDialogs(app)
    await startInstall(app, ORIGIN_A)
    await waitQuestion(app, 90_000)
    await answerQuestion(app, 'Add to browser')
    const added = await outcome(app, 1)
    if (added.outcome !== 'installed') throw new Error(`the fixture protocol was not added: ${JSON.stringify(added)}`)
    await run(app, chrome)
  } finally {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
  }
}

/**
 * Runs `expression` in the page of the fixture protocol, the page that answers the browser's reads of its names, and answers what it returns (a promise is awaited). A spec
 * uses it to change what the protocol answers between two loads, as a source that recovers does.
 */
export async function inProtocolPage<T> (app: ElectronApplication, expression: string): Promise<T> {
  const host = (await seam<Array<{ url: string }>>(app, 'hosts')).find((candidate) => candidate.url.startsWith(`${ORIGIN_A}/`))
  if (host === undefined) throw new Error('the fixture protocol\'s page is not running')
  return await app.evaluate(async ({ webContents }, [url, code]) => {
    const contents = webContents.getAllWebContents().find((candidate) => !candidate.isDestroyed() && candidate.getURL() === url)
    if (contents === undefined) throw new Error('the fixture protocol\'s page has no web contents')
    return await contents.executeJavaScript(code)
  }, [host.url, expression] as const) as T
}
