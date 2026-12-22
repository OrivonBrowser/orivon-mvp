// The model library in a hidden page of an integration, in the real shell: bundled for a page and asked through the engine's guarded `fetch`, against servers on
// this computer. Measured:
//   - it bundles for a page with no warning;
//   - an answer streams item by item over http and over https: the first piece is here before the server has sent the second;
//   - ending the call closes the socket at the server;
//   - an http address the declaration does not cover, on the home network, raises the browser's question once and then streams;
//   - the service is told `User-Agent: Orivon` and none of the library's `x-stainless-*` headers, by both adapters;
//   - a redirect is not followed.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/models/e2e/e2e-models-engine.test.ts
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { pageScript } from '../../../../scripts/build/bundles/page-script.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { answerQuestion, questionGone, readQuestion, waitQuestion } from '../../../../test/support/question-support.js'
import { devGrant, grantRequest, manifestOf } from '../../../../test/support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { btcNodeSiteFiles } from '../../../../test/apps/integrations/node-pages/btc-site.mjs'
import { seam } from '../../../../test/integrations/channel-support.js'

const SITE = 'enginenode.eth'
const ORIGIN = `https://${SITE}`
const PUBLISHER = `0x${'a1'.repeat(20)}`
const NODE = integrationPrincipal(ORIGIN, 'node') ?? ''
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
/** How long the server waits between the first and the second piece of an answer. */
const PAUSE_MS = 2_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Answer { readonly text: string, readonly firstMs: number, readonly totalMs: number, readonly stopReason: string, readonly error?: string }
interface Seen { readonly path: string, readonly headers: IncomingHttpHeaders }

const event = (name: string | undefined, data: unknown): string => `${name === undefined ? '' : `event: ${name}\n`}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`
const chunk = (content: string | undefined, finish: string | null): unknown => ({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'probe-model', choices: [{ index: 0, delta: content === undefined ? {} : { role: 'assistant', content }, finish_reason: finish }] })

const COMPLETIONS = { first: event(undefined, chunk('one ', null)), rest: event(undefined, chunk('two', null)) + event(undefined, chunk(undefined, 'stop')) + event(undefined, '[DONE]') }
const MESSAGES = {
  first: event('message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'probe-model', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }) +
    event('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }) +
    event('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'one ' } }),
  rest: event('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'two' } }) +
    event('content_block_stop', { type: 'content_block_stop', index: 0 }) +
    event('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } }) +
    event('message_stop', { type: 'message_stop' })
}

/** What the fixture servers saw: the requests, and the answers a client left before they ended. */
const seen: Seen[] = []
let left = 0

/** `/hold/...` never sends its second piece, `/moved/...` answers with a redirect to `/target`, any other path streams. */
function answer (request: IncomingMessage, response: ServerResponse): void {
  const path = request.url ?? ''
  seen.push({ path, headers: request.headers })
  request.resume()
  if (path.startsWith('/moved/')) {
    response.writeHead(302, { location: '/target' }).end()
    return
  }
  const pieces = path.endsWith('/messages') || path.includes('/messages?') ? MESSAGES : COMPLETIONS
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
  response.write(pieces.first)
  const later = path.startsWith('/hold/') ? undefined : setTimeout(() => { response.end(pieces.rest) }, PAUSE_MS)
  response.on('close', () => {
    if (response.writableEnded) return
    left += 1
    clearTimeout(later)
  })
}

const listen = async (server: Server, host: string): Promise<number> => {
  await new Promise<void>((resolve) => { server.listen(0, host, resolve) })
  return (server.address() as AddressInfo).port
}
const shut = async (server: Server): Promise<void> => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
}

/** A certificate of this computer's own name, added to the certificates the main process trusts. */
function certificate (dir: string): { cert: string, key: string } {
  const key = join(dir, 'key.pem')
  const certPath = join(dir, 'cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', key, '-out', certPath, '-days', '1'], { stdio: 'pipe' })
  return { cert: readFileSync(certPath, 'utf8'), key: readFileSync(key, 'utf8') }
}

/** An address of this computer that is not loopback, which a connect reaches the way it reaches another computer of the home network. */
const homeAddress = (): string | undefined => Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((each) => each.family === 'IPv4' && !each.internal)?.address

it('[app:integration-model-library-runs-in-its-page] the model library runs in an integration\'s page: it streams, an abort closes the socket, a home network address is asked once, the service is told the browser\'s name alone and no redirect is followed', async () => {
  // Bundled as the build bundles a packet's page script.
  const warned = vi.spyOn(console, 'warn')
  const script = await pageScript(process.cwd(), 'src/packages/models/e2e/engine-probe/probe.ts', 'engineProbe')
  expect(warned.mock.calls).toEqual([])
  // No import is left for a page to load. The one `require` of the library sits in a branch only Bun runs.
  expect(script).not.toMatch(/\bfrom ['"]node:/)
  expect(script.match(/\brequire\(['"]node:/g) ?? []).toHaveLength(1)
  console.log(`[engine] bundle: ${String(script.length)} characters`)
  warned.mockRestore()

  await runPhase('models-engine', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-models-engine-'))
    const tls = certificate(dir)
    const plain = createHttpServer(answer)
    const secure = createHttpsServer(tls, answer)
    const lan = createHttpServer(answer)
    const home = homeAddress()
    const plainPort = await listen(plain, '127.0.0.1')
    const securePort = await listen(secure, '127.0.0.1')
    const lanPort = home === undefined ? 0 : await listen(lan, home)

    const files = btcNodeSiteFiles({ esplora: 'http://esplora.models-engine.test', capabilities: { net: { https: { connect: [`localhost:${String(securePort)}`] }, tcp: { connect: [`127.0.0.1:${String(plainPort)}`], askConnect: true } } } })
    const manifest = JSON.parse(files['.well-known/orivon.json']!) as { assets: string[] }
    manifest.assets.push('engine-probe.js')
    const rig = await startRig({
      v1: await withDeclaredTree({ ...files, 'engine-probe.js': script, 'index.html': files['index.html']!.replace('<script src="/node.js"></script>', '<script src="/node.js"></script>\n<script src="/engine-probe.js"></script>'), '.well-known/orivon.json': JSON.stringify(manifest) })
    }, {})
    let app: ElectronApplication | undefined
    try {
      const names = { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER } }
      app = await launchPhase(rig, names)
      await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.models-engine', 'Model engine probe')))
      const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node', 'resolver'])
      if (installed.outcome !== 'installed') throw new Error(`the probe was not installed: ${JSON.stringify(installed)}`)
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
      app = await launchPhase(rig, { ...names, reuse: profile })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!started.ok) throw new Error(`the probe did not start: ${JSON.stringify(started)}`)

      const shell = app
      await shell.evaluate((_electron, cert) => {
        const trust = process.getBuiltinModule('node:tls')
        trust.setDefaultCACertificates([...trust.getCACertificates('default'), cert])
      }, tls.cert)
      const ask = async (argument: unknown): Promise<Answer> => await seam<Answer>(shell, 'call', NODE, 'probeModels', argument)
      const plainBase = `http://127.0.0.1:${String(plainPort)}`
      const secureBase = `https://localhost:${String(securePort)}`

      for (const [scheme, base] of [['http', plainBase], ['https', secureBase]] as const) {
        const got = await ask({ api: 'openai-completions', baseUrl: `${base}/stream/v1` })
        console.log(`[engine] ${scheme} completions: ${JSON.stringify(got)}`)
        check(`over ${scheme} the first piece is here before the second is sent (${JSON.stringify(got)})`, got.text === 'one two' && got.stopReason === 'stop' && got.firstMs >= 0 && got.firstMs < PAUSE_MS && got.totalMs >= PAUSE_MS)
      }

      seen.length = 0
      const messages = await ask({ api: 'anthropic-messages', baseUrl: `${plainBase}/stream` })
      check(`the Messages adapter streams too (${JSON.stringify(messages)})`, messages.text === 'one two' && messages.stopReason === 'stop' && messages.firstMs < PAUSE_MS)
      await ask({ api: 'openai-completions', baseUrl: `${plainBase}/stream/v1` })
      check(`both adapters were answered (${seen.map((each) => each.path).join()})`, seen.length === 2)
      for (const { path, headers } of seen) {
        const told = Object.keys(headers).filter((name) => name.startsWith('x-stainless-'))
        check(`${path} is told the browser's name and nothing of this computer (${String(headers['user-agent'])}; ${told.join()})`, headers['user-agent'] === 'Orivon' && told.length === 0)
      }

      const before = left
      const aborted = await ask({ api: 'openai-completions', baseUrl: `${plainBase}/hold/v1`, abortAfterFirst: true })
      const closed = async (): Promise<boolean> => { for (let at = 0; at < 50 && left === before; at++) await new Promise((resolve) => { setTimeout(resolve, 100) }); return left > before }
      check(`an abort ends the call and closes the socket at the server (${JSON.stringify(aborted)})`, aborted.text === 'one ' && aborted.stopReason === 'aborted' && await closed())

      seen.length = 0
      const moved = await ask({ api: 'openai-completions', baseUrl: `${plainBase}/moved/v1` })
      check(`a redirect is not followed (${JSON.stringify(moved)})`, moved.stopReason === 'error' && moved.text === '' && seen.length === 1)

      if (home === undefined) throw new Error('this computer has no address but loopback, so the home network point cannot be measured')
      const lanBase = `http://${home}:${String(lanPort)}/stream/v1`
      seen.length = 0
      const asking = ask({ api: 'openai-completions', baseUrl: lanBase })
      const page = await waitQuestion(app)
      const said = await readQuestion(page)
      check(`the question names the address (${JSON.stringify(said)})`, said.message.includes(home) && seen.length === 0)
      await answerQuestion(app, 'Allow')
      const first = await asking
      console.log(`[engine] home network after the question: ${JSON.stringify(first)}`)
      check(`allowed, the answer streams (${JSON.stringify(first)})`, first.text === 'one two' && first.totalMs >= PAUSE_MS)
      const again = await ask({ api: 'openai-completions', baseUrl: lanBase })
      check(`and the address is not asked about again (${JSON.stringify(again)})`, again.text === 'one two' && again.firstMs < PAUSE_MS && await questionGone(app))
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
      await Promise.all([shut(plain), shut(secure), ...(lan.listening ? [shut(lan)] : [])])
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
