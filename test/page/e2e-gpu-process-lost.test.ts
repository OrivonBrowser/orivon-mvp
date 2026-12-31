// The graphics process is lost again and again, as a faulty program in one page or a driver's reset loses it: a page
// loaded again draws with WebGL, and so does a page opened later, with no new start of Orivon. Chromium's own limit takes WebGL from every page
// at the third loss (src/main/graphics/gpu-loss-limit.ts). SwiftShader draws, so no graphics card is needed; on a
// computer that has one Chromium may refuse every page for two minutes first, which is waited out.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'

const PAGE = `<!doctype html><title>gl</title><canvas id="c"></canvas><script>
const gl = document.getElementById('c').getContext('webgl2')
window.draws = () => gl !== null && !gl.isContextLost()
</script>`

const BLOCKED_MS = 150_000

/** One more than the losses after which Chromium takes WebGL away, and fewer than the five in a minute that give its limit back. */
const LOSSES = 4

let server: FixtureServer

beforeAll(async () => { server = await startServer((_request, response) => { html(response, PAGE) }) })

afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('gives WebGL to a page loaded again, and to later ones, after the graphics process was lost four times', async () => {
  const { app, chrome } = await launchShell({ args: ['--enable-unsafe-swiftshader'] })
  try {
    const view = await visit(app, chrome, `${server.origin}/`)
    expect(await view.evaluate('draws()')).toBe(true)
    const graphics = async (): Promise<number | undefined> => await app.evaluate(({ app: electron }) => electron.getAppMetrics().find((one) => one.type === 'GPU')?.pid)
    let last: number | undefined
    for (let loss = 1; loss <= LOSSES; loss++) {
      expect(await waitFor(async () => { const pid = await graphics(); return pid !== undefined && pid !== last })).toBe(true)
      last = await graphics()
      process.kill(last as number, 'SIGKILL')
      expect(await waitFor(async () => { const pid = await graphics(); return pid !== undefined && pid !== last }), 'the graphics process started again').toBe(true)
      await delay(500)
      await view.reload()
    }
    const drawsAgain = async (): Promise<boolean> => {
      if (await view.evaluate('draws()')) return true
      await delay(5000)
      await view.reload()
      return false
    }
    expect(await waitFor(drawsAgain, BLOCKED_MS), 'WebGL after the losses').toBe(true)
    const later = await visit(app, chrome, `${server.origin}/later`)
    expect(await later.evaluate('draws()')).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS + BLOCKED_MS)
