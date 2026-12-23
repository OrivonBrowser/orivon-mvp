import { describe, expect, it } from 'vitest'
import { proxyTransport } from '../proxy-transport.js'

const says = (...answers: Array<string | Error>): Array<() => Promise<string>> => answers.map((answer) => async () => { if (answer instanceof Error) throw answer; return answer })
const how = async (...answers: Array<string | Error>): Promise<string> => await proxyTransport('proxy.corp', 443, says(...answers))

describe('how a proxy that asked for a sign-in is reached', () => {
  it('is what the settings say of that very host and port', async () => {
    expect(await how('HTTPS proxy.corp:443')).toBe('https')
    expect(await how('PROXY proxy.corp:443')).toBe('http')
    expect(await how('PROXY other.corp:443; HTTPS PROXY.corp:443')).toBe('https')
    expect(await proxyTransport('2001:db8::1', 3128, says('PROXY [2001:db8::1]:3128'))).toBe('http')
  })

  it('is in the clear when any entry of the answer names it so', async () => {
    expect(await how('HTTPS proxy.corp:443; PROXY proxy.corp:443')).toBe('http')
  })

  it('is asked of the next settings when the first name another proxy or do not answer, and is unknown when none names it', async () => {
    expect(await how('DIRECT', new Error('no answer'), 'HTTPS proxy.corp:443')).toBe('https')
    expect(await how('PROXY proxy.corp:8443', 'DIRECT', 'nonsense')).toBe('unknown')
    expect(await how()).toBe('unknown')
  })
})
