import { describe, expect, it } from 'vitest'
import { heliosChunkProblem, heliosManualChunks } from '../bundles/helios-chunk.js'

const GLUE = 'imports.wbg.__wbg_now_807e54c39636c349 = function() {\n    return Date.now();\n  };'

describe('heliosManualChunks', () => {
  it('puts the modules of Helios, and no others, in its own chunk', () => {
    expect(heliosManualChunks('/o/node_modules/@a16z/helios/dist/lib.mjs')).toBe('helios')
    expect(heliosManualChunks('C:\\o\\node_modules\\@a16z\\helios\\dist\\lib.mjs')).toBe('helios')
    expect(heliosManualChunks('/o/node_modules/uuid/dist/index.js')).toBeUndefined()
    expect(heliosManualChunks('/o/src/protocols/verifier-host/light-client/clock.ts')).toBeUndefined()
  })
})

describe('heliosChunkProblem', () => {
  it('has none when the glue is in the one chunk the clock correction matches', () => {
    expect(heliosChunkProblem([{ fileName: 'chunks/helios-AbC12.js', code: GLUE }, { fileName: 'verifier-host.js', code: 'Date.now()' }])).toBeUndefined()
  })

  it('refuses the glue in a file the clock correction does not match', () => {
    expect(heliosChunkProblem([{ fileName: 'chunks/lib-AbC12.js', code: GLUE }])).toMatch(/never reach Helios.*out\/main\/chunks\/lib-AbC12\.js/)
  })

  it('refuses a build where the glue is in no chunk, or in two', () => {
    expect(heliosChunkProblem([{ fileName: 'chunks/helios-AbC12.js', code: 'return Date.now()' }])).toMatch(/it is in 0$/)
    expect(heliosChunkProblem([{ fileName: 'chunks/helios-AbC12.js', code: GLUE }, { fileName: 'index.js', code: GLUE }])).toMatch(/it is in 2 /)
  })
})
