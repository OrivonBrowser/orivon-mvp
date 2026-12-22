// test:changed reads src/packages/helios/
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInThisContext } from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { HELIOS_ORIGIN, HELIOS_SCRIPT_PATH } from '../../../src/packages/helios/integration/declaration.js'
import { installHeliosClock, resetHeliosClock, setHeliosClockLead } from '../../../src/packages/helios/integration/light-client/clock.js'
import { CLOCK_GLUE, heliosClockProblem } from '../bundles/helios-chunk.js'
import { pageScript } from '../bundles/page-script.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const URL_OF_PAGE_SCRIPT = `${HELIOS_ORIGIN}${HELIOS_SCRIPT_PATH}`
const GLUE = 'I.wbg.__wbg_now_807e54c39636c349 = function() {\n    return Date.now();\n  };'

afterEach(() => { resetHeliosClock() })

describe('heliosClockProblem', () => {
  it('has none for the glue in a page script or a chunk, wherever it is served from', () => {
    expect(heliosClockProblem([{ url: URL_OF_PAGE_SCRIPT, code: GLUE }], 1)).toBeUndefined()
    expect(heliosClockProblem([{ url: URL_OF_PAGE_SCRIPT, code: 'imports.wbg.__wbg_now_807e = function () {\n const ret = Date.now();\n return ret;\n };' }], 1)).toBeUndefined()
    expect(heliosClockProblem([{ url: 'out/main/chunks/lib-AbC12.js', code: GLUE }])).toBeUndefined()
  })

  it('refuses a build that should hold the glue and holds none, or two', () => {
    expect(heliosClockProblem([{ url: URL_OF_PAGE_SCRIPT, code: 'return Date.now()' }], 1)).toMatch(/it is there 0 time/)
    expect(heliosClockProblem([{ url: URL_OF_PAGE_SCRIPT, code: `${GLUE}\n${GLUE}` }], 1)).toMatch(/it is there 2 time/)
  })
})

describe('the Helios package page script, as the build makes it', () => {
  it("holds no copy of the WebAssembly, which the page reads from the packet's files", async () => {
    const code = await pageScript(root, 'src/packages/helios/integration/helios-host.ts', 'orivonPacket')
    expect(code).not.toContain('data:application/wasm;base64,')
    expect(code).not.toMatch(/AGFzbQ[A-Za-z0-9+/]{100}/)
    expect(code.length).toBeLessThan(2_000_000)
  }, 120_000)

  it('reads the time through the lead: the frame of its glue is one the clock correction matches', async () => {
    const code = await pageScript(root, 'src/packages/helios/integration/helios-host.ts', 'orivonPacket')
    expect(heliosClockProblem([{ url: URL_OF_PAGE_SCRIPT, code }], 1)).toBeUndefined()

    const [glue] = [...code.matchAll(CLOCK_GLUE)]
    const [object] = (glue?.[1] ?? '').split('.')
    const name = (glue?.[1] ?? '').split('.').at(-1) ?? ''
    // Run under the page's address, so the stack names what it names in the page.
    const read = runInThisContext(`const ${object ?? ''} = { wbg: {} }; ${glue?.[1] ?? ''} = ${glue?.[2] ?? ''}; ${object ?? ''}.wbg.${name}`, { filename: URL_OF_PAGE_SCRIPT }) as () => number

    installHeliosClock()
    setHeliosClockLead(3_600_000)
    const lead = read() - Date.now()
    expect(lead).toBeGreaterThan(3_590_000)
    expect(lead).toBeLessThan(3_610_000)
  }, 120_000)
})
