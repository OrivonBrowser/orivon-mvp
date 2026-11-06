// The scripted model is a page and cannot import the shared rules, so it holds a copy: this table holds the two to each other.
import { describe, expect, it } from 'vitest'
import { scriptedModelSource } from '../../../../../test/apps/integrations/scripted-model/site.mjs'
import { requestProblem } from '../request-rules.js'
import { INVALID_REQUESTS, VALID_REQUESTS } from './request-cases.js'
import type { ModelRequest } from '../model-types.js'

interface Engine { readonly respond: (context: { signal: AbortSignal }, request: unknown) => AsyncGenerator<unknown, unknown> }

function engine (): Engine {
  const window: Record<string, any> = { nodeName: 'a' }
  new Function('window', scriptedModelSource())(window)
  return { respond: window.scriptedModel.respond }
}

/** The code the scripted model answers `request` with before its first item, or undefined when it answers. */
async function refusalOf (request: ModelRequest): Promise<string | undefined> {
  try {
    await engine().respond({ signal: new AbortController().signal }, request).next()
    return undefined
  } catch (error) {
    return (error as { code?: string }).code
  }
}

describe('the scripted model and the shared rules of a request', () => {
  it.each(VALID_REQUESTS)('both accept %s', async (_name, request) => {
    expect(requestProblem(request)).toBeUndefined()
    expect(await refusalOf(request)).toBeUndefined()
  })

  it.each(INVALID_REQUESTS)('both refuse %s', async (_name, request) => {
    expect(requestProblem(request)).toBeTypeOf('string')
    expect(await refusalOf(request)).toBe('invalid')
  })
})
