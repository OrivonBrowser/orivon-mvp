import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// test:changed reads src/main/integration-host/

const DIRECTORY = fileURLToPath(new URL('..', import.meta.url))
const sources = readdirSync(DIRECTORY).filter((name) => name.endsWith('.ts')).map((name) => ({ name, code: withoutComments(readFileSync(join(DIRECTORY, name), 'utf8')) }))

function withoutComments (text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')
}

/** The one file that names whom a chain serves: it keeps the root of the chain for the slots and the status line, and sends the document none of it. */
const KEEPS_CHAIN_ROOT = ['channel.ts']

describe('what the files of the integration host never do', () => {
  it('finds the files it checks', () => {
    expect(sources.map((source) => source.name)).toEqual(expect.arrayContaining(['host-session.ts', 'host-view.ts', 'host-handler.ts']))
  })

  it('call a session\'s webRequest directly: a second listener on an event replaces the first, the route guard\'s and the port gate\'s with it', () => {
    for (const { name, code } of sources) expect(code, name).not.toMatch(/\.webRequest\b/)
  })

  it('reach the standard router or the caller of a call: a hosted integration is told what its own call carries and nothing more', () => {
    for (const { name, code } of sources) expect(code, name).not.toMatch(/partiesOf|StandardRouter|ctx\.standards/)
    for (const { name, code } of sources.filter((source) => !KEEPS_CHAIN_ROOT.includes(source.name))) expect(code, name).not.toMatch(/onBehalfOf/)
  })

  it('send the document a party: the messages to it are built from the call\'s code, function, arguments, depth and deadline', () => {
    const channel = sources.find((source) => source.name === 'channel.ts')?.code ?? ''
    const sends = channel.match(/send\(\{[^}]*\}\)/g) ?? []
    expect(sends.length).toBeGreaterThan(0)
    for (const sent of sends) expect(sent, sent).not.toMatch(/onBehalfOf|caller|origin|principal|serves/)
  })

  it('hand the broker, the grants or a reach to the handler that serves the bundle', () => {
    for (const { name, code } of sources.filter((source) => !source.name.includes('seam'))) expect(code, name).not.toMatch(/liveCspHeaderFor|reachOnlyHandlerFor|authoriseReach|appSession\.fetch|\.fetch\(/)
  })
})
