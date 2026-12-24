// The ports a holder names: `port` of the router calls is a whole number from 1024 to 65535 or the call is invalid. `localPort` of net.connect is a number here, and which
// numbers it may be is the broker's to say (../../tests/net-connect-source-port.test.ts).

import { describe, expect, it } from 'vitest'
import { isNetConnectParams, isRouterPortParams } from '../ipc-validation.js'

describe('net.connect\'s localPort', () => {
  it('is absent, or a number', () => {
    expect(isNetConnectParams({ host: 'a.example', port: 443 })).toBe(true)
    expect(isNetConnectParams({ host: 'a.example', port: 443, localPort: undefined })).toBe(true)
    for (const localPort of [0, 1024, 50_000, 65_535]) expect(isNetConnectParams({ host: 'a.example', port: 443, localPort })).toBe(true)
  })

  it.each(['50000', null, {}])('is a shape error as %j', (localPort) => {
    expect(isNetConnectParams({ host: 'a.example', port: 443, localPort })).toBe(false)
  })
})

describe('the router calls\' port', () => {
  it('is a whole number from 1024 to 65535 in an object', () => {
    for (const port of [1024, 49_152, 65_535]) expect(isRouterPortParams({ port })).toBe(true)
  })

  it.each([undefined, 0, 80, 1023, 65_536, 1.5, '50000', null])('is a shape error as %j', (port) => {
    expect(isRouterPortParams({ port })).toBe(false)
  })

  it.each([null, undefined, 50_000, '50000', []])('is a shape error for the payload %j', (payload) => {
    expect(isRouterPortParams(payload)).toBe(false)
  })
})
