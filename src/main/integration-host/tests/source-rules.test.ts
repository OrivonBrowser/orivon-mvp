import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const DIRECTORY = fileURLToPath(new URL('..', import.meta.url))
const sources = readdirSync(DIRECTORY).filter((name) => name.endsWith('.ts')).map((name) => ({ name, code: withoutComments(readFileSync(join(DIRECTORY, name), 'utf8')) }))

function withoutComments (text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')
}

describe('what the files of the integration host never do', () => {
  it('finds the files it checks', () => {
    expect(sources.map((source) => source.name)).toEqual(expect.arrayContaining(['host-session.ts', 'host-view.ts', 'host-handler.ts']))
  })

  it('call a session\'s webRequest directly: a second listener on an event replaces the first, the route guard\'s and the port gate\'s with it', () => {
    for (const { name, code } of sources) expect(code, name).not.toMatch(/\.webRequest\b/)
  })

  it('reach the standard router or the caller of a call: a hosted integration is told what its own call carries and nothing more', () => {
    for (const { name, code } of sources) expect(code, name).not.toMatch(/partiesOf|StandardRouter|ctx\.standards|onBehalfOf/)
  })

  it('hand the broker, the grants or a reach to the handler that serves the bundle', () => {
    for (const { name, code } of sources.filter((source) => !source.name.includes('seam'))) expect(code, name).not.toMatch(/liveCspHeaderFor|reachOnlyHandlerFor|authoriseReach|appSession\.fetch|\.fetch\(/)
  })
})
