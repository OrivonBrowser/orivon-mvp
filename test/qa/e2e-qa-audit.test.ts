// The layout audit (qa-layout-audit.mjs) is only worth trusting if it is
// shown to fire. This serves one page with one deliberate defect per rule and
// one clean page, and asserts that every rule fires on the first and none on
// the second, so a green visual run cannot come from an audit that sees nothing.
//
// Run: node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/qa/e2e-qa-audit.test.ts

import pngjs from 'pngjs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { auditLayout, applyAllowlist } from '../support/qa-visual.js'

const { PNG } = pngjs

const BROKEN = `<!doctype html><meta charset="utf-8"><title>broken</title>
<style>
  body { margin: 0; font: 16px sans-serif }
  #wide { width: 3000px; height: 20px; background: #ddd }
  #clip { width: 60px; overflow: hidden; white-space: nowrap }
  #under, #cover { position: absolute; left: 20px; top: 200px; width: 120px; height: 40px }
  #cover { background: red }
  #ghost { width: 0; height: 0; padding: 0; border: 0; overflow: hidden }
  #dlg { position: absolute; left: 0; top: 300px; width: 200px; height: 80px; background: #eee }
</style>
<div id="wide">wide</div>
<div id="clip">this text is far too long for a sixty pixel wide box</div>
<button id="under">Under</button><div id="cover"></div>
<button id="ghost">Ghost</button>
<img src="/missing.png" alt="missing" width="20" height="20">
<svg id="empty" width="20" height="20"></svg>
<div id="dlg" role="dialog" aria-label="Off centre">Dialog</div>
<button id="mismatch" disabled aria-disabled="false">Mismatch</button>`

const CLEAN = `<!doctype html><meta charset="utf-8"><title>clean</title>
<style>
  body { margin: 0; font: 16px sans-serif; padding: 16px }
  .ellipsis { width: 60px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
  #dlg { position: fixed; left: 50%; top: 30%; transform: translateX(-50%); width: 300px; padding: 12px; background: #eee }
</style>
<h1>Clean page</h1>
<p class="ellipsis">a title that is cut with an ellipsis on purpose</p>
<a href="/next">A link</a> <button>Enabled</button> <button disabled aria-disabled="true">Disabled</button>
<input aria-label="Name" value="x">
<img src="/ok.png" alt="ok" width="20" height="20">
<svg width="20" height="20"><circle cx="10" cy="10" r="8"/></svg>
<div id="dlg" role="dialog" aria-label="Centred">Dialog</div>`

// A list that scrolls inside a box with a footer right under it, the shape of the payment sheet's routes above its buttons. `.edge`
// is cut by the box and its centre is the box's last row: the footer starts there, and the control is not under it. The second box
// has the same list with a veil laid over the control's visible part: a real cover, which must still be found.
const EDGE = `<!doctype html><meta charset="utf-8"><title>edge</title>
<style>
  body { margin: 0; font: 16px sans-serif }
  .box { position: relative; height: 100px; overflow-y: auto }
  .foot { height: 30px; background: #ccc }
  .tall { height: 300px }
  .edge { display: block; margin-top: 80px; height: 40px }
  .veil { position: absolute; left: 0; top: 80px; width: 100%; height: 20px; background: red }
</style>
<div class="box"><button class="edge">Cut by the box</button><div class="tall"></div></div><div class="foot">Footer</div>
<div class="box"><button class="edge">Veiled in the box</button><div class="veil"></div><div class="tall"></div></div><div class="foot">Footer</div>`

// A page like the package page: a header above a body that scrolls, and a card that clips its own overflow inside the body. The body is scrolled so the
// first card's button sits under the header, which is out of view and not covered; the third card has a veil over its button inside the visible part of the
// body, which is a real cover and must still be found.
const NESTED = `<!doctype html><meta charset="utf-8"><title>nested</title>
<style>
  body { margin: 0; font: 16px sans-serif }
  .page { display: flex; flex-direction: column; height: 100vh; overflow: clip }
  .head { flex: none; height: 80px; background: #ddd }
  .body { flex: 1 1 auto; min-height: 0; overflow-y: auto; position: relative }
  .card { overflow: hidden; border-radius: 8px; margin-top: 200px }
  .first { margin-top: 0 }
  .veil { position: absolute; left: 0; width: 100%; height: 40px; background: red }
  .tall { height: 1200px }
</style>
<div class="page"><div class="head">Header</div><div class="body" id="body">
<div class="card first"><button>Under the header</button></div>
<div class="card"><button>In view</button></div>
<div class="card"><button id="veiled">Veiled in view</button></div><div class="veil" id="veil"></div>
<div class="tall"></div></div></div>
<script>
  const body = document.getElementById('body')
  body.scrollTop = 30
  const target = document.getElementById('veiled').getBoundingClientRect()
  document.getElementById('veil').style.top = (target.top - body.getBoundingClientRect().top + body.scrollTop - 5) + 'px'
</script>`

const OK_PNG = PNG.sync.write(new PNG({ width: 2, height: 2 }))
const EXPECTED_RULES = ['outside-viewport', 'clipped-text', 'overlapped-control', 'invisible-control', 'unexpected-scroll', 'broken-image', 'modal-placement', 'disabled-mismatch']

let server: FixtureServer
beforeAll(async () => {
  server = await startServer((req, res) => {
    if (req.url === '/broken') html(res, BROKEN)
    else if (req.url === '/clean') html(res, CLEAN)
    else if (req.url === '/edge') html(res, EDGE)
    else if (req.url === '/nested') html(res, NESTED)
    else if (req.url === '/ok.png') { res.setHeader('content-type', 'image/png'); res.end(OK_PNG) }
    else html(res, 'not found', 404)
  })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('fires every audit rule on a page broken on purpose, and none on a clean page', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('layout audit self-test', async (check) => {
      const broken = await visit(app, chrome, `${server.origin}/broken`)
      const found = await auditLayout(broken)
      const rules = new Set(found.findings.map((f) => f.rule))
      for (const rule of EXPECTED_RULES) {
        check(`fires ${rule} on the broken page`, rules.has(rule), `rules seen: ${[...rules].join(', ') || 'none'}`)
      }
      check('names the covering element for the overlapped button', found.findings.some((f) => f.rule === 'overlapped-control' && f.selector.includes('Under') && f.detail.includes('#cover')), JSON.stringify(found.findings.filter((f) => f.rule === 'overlapped-control')))

      check('catches an svg that renders nothing, separately from the missing image', found.findings.some((f) => f.rule === 'broken-image' && f.detail.includes('svg renders nothing')), JSON.stringify(found.findings.filter((f) => f.rule === 'broken-image')))

      const allowed = applyAllowlist(found.findings, [{ rule: 'modal-placement', reason: 'this dialog is off centre on purpose' }])
      check('an allowlisted rule moves to allowed, with its reason', allowed.findings.every((f) => f.rule !== 'modal-placement') && allowed.allowed.some((f) => f.rule === 'modal-placement' && f.reason !== ''))

      const edge = await auditLayout(await visit(app, chrome, `${server.origin}/edge`))
      const covered = edge.findings.filter((f) => f.rule === 'overlapped-control')
      check('a control cut by its scroll box is not reported as covered by what starts where the box ends', !covered.some((f) => f.selector.includes('Cut by the box')), JSON.stringify(covered))
      check('a control cut by its scroll box is still reported when something covers the part in view', covered.some((f) => f.selector.includes('Veiled in the box') && f.detail.includes('div.veil')), JSON.stringify(covered))

      const nested = await auditLayout(await visit(app, chrome, `${server.origin}/nested`))
      const nestedCovered = nested.findings.filter((f) => f.rule === 'overlapped-control')
      check('a control scrolled out of the body, under the header above it, is not reported as covered by the header', !nestedCovered.some((f) => f.selector.includes('Under the header')), JSON.stringify(nestedCovered))
      check('a control in view in the same body is not reported', !nestedCovered.some((f) => f.selector.includes('In view')), JSON.stringify(nestedCovered))
      check('a control in view of the body is still reported when something covers it', nestedCovered.some((f) => f.selector.includes('Veiled in view') && f.detail.includes('#veil')), JSON.stringify(nestedCovered))

      const clean = await visit(app, chrome, `${server.origin}/clean`)
      await clean.waitForFunction(() => Array.from(document.images).every((i) => i.complete))
      const quiet = await auditLayout(clean)
      check('reports nothing on the clean page', quiet.findings.length === 0, JSON.stringify(quiet.findings))
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
