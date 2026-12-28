// A page that holds a strict Content-Security-Policy (`default-src 'self'`: no inline style, no inline script) keeps the
// browser's marks. The browser draws each `<orivon-mark>` into a closed root of its own inside the page's element; a
// stylesheet written into that root as a `<style>` element is an inline style to the page's policy, which refuses it, so a
// mark would come out as a default button. The marks here are read against the same page served with no policy: each
// face has the style the shared sheet gives it, none of the page's policy violations is the browser's, and the sheets the
// browser puts in the document (the one that keeps a mark visible) and the values it sets through script still apply.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-orivon-mark-page-policy.test.ts
import { afterAll, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { launchShell, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { appManifest, grantApp } from '../app-behaviours/app-behaviour-support.js'
import { MARKS_FILE, bucketFile, bucketOf, listen } from './score-provider-support.js'
import { buttonStyleOf, facesWhen, SCRIPT_ROUTES } from './orivon-mark-support.js'
import type { FaceReading } from './orivon-mark-support.js'

const PROVIDER_NAME = 'Policy e2e provider'
const TEST_TIMEOUT_MS = 300_000
const POLICY = "default-src 'self'"

const id = (hex: string): string => `sha256:${hex.repeat(32)}`
const L4 = id('a1')
const L3 = id('b2')
const L1 = id('c3')
const WARNED = id('d4')
const UNJUDGED = id('e5')

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const mark = (name: string, of: string, extra = ''): string => `<p><orivon-mark id="${name}" of="${of}" ${extra}></orivon-mark></p>`

/** The ids of the page's marks, in the order they are written. */
const NAMES = ['web3', 'web25', 'web2', 'warned', 'unjudged'] as const

/** Every file is the page's own, so the policy holds with nothing inline: the page's rules and its scripts are same-origin files. */
const page = (title: string, body: string, head = '<link rel="stylesheet" href="/page.css">', scripts = ''): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>${head}<body><script src="/violations.js"></script>${body}${scripts}</body>`

const MARKS_PAGE = page('policy marks', [mark('web3', L4), mark('web25', L3), mark('web2', L1, 'size="s"'), mark('warned', WARNED), mark('unjudged', UNJUDGED)].join(''))

/** A page that styles the element out of sight in a sheet and from script, both `!important`, and marks a region as a window drag. */
const GUARD_PAGE = page('policy guard', `${mark('guarded', L4)}<div id="dragger">drag</div>`, '<link rel="stylesheet" href="/guard.css"><link rel="stylesheet" href="/drag.css">', '<script src="/guard.js"></script>')

const FILES: Readonly<Record<string, { type: string, body: string }>> = {
  ...SCRIPT_ROUTES,
  '/': { type: 'text/html; charset=utf-8', body: MARKS_PAGE },
  '/guard': { type: 'text/html; charset=utf-8', body: GUARD_PAGE },
  '/page.css': { type: 'text/css', body: 'body{margin:0;padding:12px;font:14px sans-serif;background:#fff;color:#111}p{margin:8px 0}' },
  '/drag.css': { type: 'text/css', body: '#dragger{-webkit-app-region:drag!important}' },
  '/violations.js': { type: 'text/javascript', body: `window.__violations = [];
document.addEventListener('securitypolicyviolation', (event) => { window.__violations.push(event.effectiveDirective + ' | ' + event.blockedURI) });` }
}

/** The properties of a drawn button that the shared sheet decides and a default button does not have. */
const STYLE_PROPERTIES = ['display', 'height', 'border-top-width', 'border-top-style', 'border-top-left-radius', 'background-color', 'box-shadow', 'font-size', 'font-weight', 'cursor', 'color'] as const

const byId = (faces: readonly FaceReading[], name: string): FaceReading | undefined => faces.find((face) => face.id === name)

async function violationsOf (view: Page): Promise<string[]> {
  return await view.evaluate(() => (window as unknown as { __violations: string[] }).__violations)
}

it('[app:mark-element-draws-under-the-pages-policy] a page whose policy allows no inline style has its orivon-mark elements drawn in the shared sheet, with no violation the browser caused, and the sheet that keeps a mark visible still applies', async () => {
  const entries = new Map<string, string>([
    ['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })],
    ['/score/marks.json', MARKS_FILE],
    [`/score/website/${bucketOf(L4)}.json`, bucketFile(L4, 4, undefined, { mark: 'audited' })],
    [`/score/website/${bucketOf(L3)}.json`, bucketFile(L3, 3)],
    [`/score/website/${bucketOf(L1)}.json`, bucketFile(L1, 1)],
    [`/score/website/${bucketOf(WARNED)}.json`, bucketFile(WARNED, 3, undefined, { warnings: [{ kind: 'phishing' }] })]
  ])
  const provider = await listen((req, res) => {
    const body = entries.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  /** The page's files from a loopback server, with `policy` as the page's Content-Security-Policy when given. */
  const serve = async (policy: string | undefined): Promise<FixtureServer> => await startServer((req, res) => {
    const file = FILES[(req.url ?? '/').split('?')[0] ?? '/']
    if (file === undefined) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return }
    res.writeHead(200, { 'content-type': file.type, ...(policy === undefined ? {} : { 'content-security-policy': policy }) }).end(file.body)
  })
  const withPolicy = await serve(POLICY)
  const without = await serve(undefined)
  const manifest = appManifest('orivon-mark-policy', { secrets: {}, trust: { score: true } })

  try {
    await runPhase('orivon-mark under a page policy', async (check) => {
      const { app, chrome } = await launchShell({
        env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_SCORE_MARKS_DELAY_MS: '0' },
        seedProfile: async (dir: string) => {
          await mkdir(dir, { recursive: true })
          await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
        }
      })
      try {
        for (const site of [withPolicy, without]) await grantApp(app, site.origin, manifest, [{ capability: 'trust.score', patterns: [] }])
        const drawn = (faces: readonly FaceReading[]): boolean => faces.length === NAMES.length && faces.every((face) => face.drawn) && byId(faces, 'web3')?.look === 'web3' && byId(faces, 'web3')?.chip?.shown === true

        // The page with the policy: every mark is drawn, from the provider, in its own style.
        const view = await visit(app, chrome, `${withPolicy.origin}/`)
        const faces = await facesWhen(view, drawn)
        check(`the five marks are drawn from the provider under the policy (${JSON.stringify(faces.map((face) => [face.id, face.mark, face.warned]))})`,
          faces.map((face) => face.mark).join() === 'Web3,Web2.5,Web2,Web2.5,Web?' && byId(faces, 'warned')?.warned === true)
        check(`the provider's look reaches the mark through script, a value an inline-style rule does not govern (${byId(faces, 'web3')?.tone ?? 'none'}, ${byId(faces, 'web3')?.chip?.text ?? 'none'})`,
          byId(faces, 'web3')?.tone === '#7c3aed' && byId(faces, 'web3')?.chip?.text === 'Audited')

        const styles = new Map<string, Record<string, string> | null>()
        for (const name of NAMES) styles.set(name, await buttonStyleOf(view, name, STYLE_PROPERTIES))
        const web3 = styles.get('web3')
        check(`a mark's button has the shared sheet's shape, not a default button's (${JSON.stringify(web3)})`,
          web3 !== null && web3 !== undefined && web3['display'] === 'flex' && web3['height'] === '20px' && web3['border-top-width'] === '0px' && web3['border-top-left-radius'] === '999px' && web3['font-size'] === '11px' && web3['cursor'] === 'pointer')
        check(`and the small one is the small shape (${styles.get('web2')?.['height'] ?? 'none'})`, styles.get('web2')?.['height'] === '18px')

        // Elements the page adds later, and one it empties, are drawn again by the same path.
        await view.evaluate(() => {
          const host = document.createElement('orivon-mark')
          host.id = 'late'
          host.setAttribute('of', 'sha256:' + 'a1'.repeat(32))
          document.body.append(host)
          ;(document.getElementById('web25') as HTMLElement).innerHTML = ''
        })
        const later = await facesWhen(view, (found) => byId(found, 'late')?.mark === 'Web3' && byId(found, 'web25')?.drawn === true && byId(found, 'web25')?.spans === 1)
        check(`an element added after the first draw and one the page emptied are drawn (${byId(later, 'late')?.mark ?? 'none'}, ${byId(later, 'web25')?.spans ?? 'none'} drawing)`,
          byId(later, 'late')?.mark === 'Web3' && byId(later, 'web25')?.mark === 'Web2.5' && byId(later, 'web25')?.spans === 1)
        const lateStyle = await buttonStyleOf(view, 'late', STYLE_PROPERTIES)
        const redrawnStyle = await buttonStyleOf(view, 'web25', STYLE_PROPERTIES)
        check(`and in the same style as the first ones (${JSON.stringify(lateStyle)})`, JSON.stringify(lateStyle) === JSON.stringify(styles.get('web3')) && redrawnStyle?.['height'] === '20px' && redrawnStyle['border-top-width'] === '0px')

        await delay(ABSENCE_SETTLE_MS)
        const violations = await violationsOf(view)
        check(`the page heard no policy violation while every mark was drawn (${JSON.stringify(violations)})`, violations.length === 0)

        // The policy is in force, and the listener hears: a style element the page itself writes is refused, and said so.
        await view.evaluate(() => { const style = document.createElement('style'); style.textContent = 'body{margin:1px}'; document.head.append(style) })
        const heard = await waitFor(async () => (await violationsOf(view)).length > 0, 10_000)
        const sentinel = await violationsOf(view)
        check(`a style element the page writes is refused by its policy and the page hears it, so a quiet page above means something (${JSON.stringify(sentinel)})`, heard && sentinel.length === 1 && sentinel[0]?.startsWith('style-src-elem') === true)

        // The same page with no policy: every mark's button is styled exactly as above.
        const open = await visit(app, chrome, `${without.origin}/`)
        const openFaces = await facesWhen(open, drawn)
        check(`the page with no policy draws the same marks (${JSON.stringify(openFaces.map((face) => face.mark))})`, openFaces.map((face) => face.mark).join() === faces.map((face) => face.mark).join())
        const same: string[] = []
        for (const name of NAMES) if (JSON.stringify(await buttonStyleOf(open, name, STYLE_PROPERTIES)) !== JSON.stringify(styles.get(name))) same.push(name)
        check(`each mark under the policy has the style it has without one (differs: ${same.join(', ') || 'none'})`, same.length === 0)
        check(`and a page with no policy heard no violation either (${JSON.stringify(await violationsOf(open))})`, (await violationsOf(open)).length === 0)

        // The sheets the browser inserts into the document, which a page cannot remove, still apply under the policy.
        const guardView = await visit(app, chrome, `${withPolicy.origin}/guard`)
        await facesWhen(guardView, (found) => byId(found, 'guarded')?.mark === 'Web3')
        const guarded = await guardView.evaluate(() => {
          const style = getComputedStyle(document.getElementById('guarded') as HTMLElement)
          const region = getComputedStyle(document.getElementById('dragger') as HTMLElement)
          return { opacity: style.opacity, filter: style.filter, transform: style.transform, visibility: style.visibility, region: region.getPropertyValue('-webkit-app-region') }
        })
        check(`a mark the page hides with !important rules in a sheet and from script is kept visible, and a drag region the page declares is refused (${JSON.stringify(guarded)})`,
          guarded.opacity === '1' && guarded.filter === 'none' && guarded.transform === 'none' && guarded.visibility === 'visible' && guarded.region === 'no-drag')
        check(`and that page heard no violation (${JSON.stringify(await violationsOf(guardView))})`, (await violationsOf(guardView)).length === 0)
      } finally {
        await closeElectron(app)
      }
    })
  } finally {
    await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }) })
    for (const server of [withPolicy, without]) await server.close()
  }
}, TEST_TIMEOUT_MS)
