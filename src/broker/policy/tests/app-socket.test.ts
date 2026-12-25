import { describe, expect, it } from 'vitest'
import { appSocketAllowed } from '../app-socket.js'

const APP = 'https://app.example.com'

describe('appSocketAllowed', () => {
  it('admits the app\'s own host, and no other, with no grant', () => {
    expect(appSocketAllowed('wss://app.example.com/live', APP, [])).toBe(true)
    expect(appSocketAllowed('wss://other.example.com/', APP, [])).toBe(false)
    expect(appSocketAllowed('wss://app.example.com:8443/', APP, [])).toBe(false)
  })

  it('admits a granted host and port, over ws and wss, and no other port', () => {
    const patterns = ['chat.example.com:443', 'localhost:8001-8002']
    expect(appSocketAllowed('wss://chat.example.com/x', APP, patterns)).toBe(true)
    expect(appSocketAllowed('ws://localhost:8002/', APP, patterns)).toBe(true)
    expect(appSocketAllowed('wss://chat.example.com:444/', APP, patterns)).toBe(false)
    expect(appSocketAllowed('ws://localhost:8003/', APP, patterns)).toBe(false)
  })

  it('admits any port of a host granted with every port', () => {
    expect(appSocketAllowed('wss://relay.example.com:9735/', APP, ['relay.example.com:*'])).toBe(true)
  })

  it('refuses what is not a WebSocket address', () => {
    expect(appSocketAllowed('not a url', APP, ['*:*'])).toBe(false)
  })
})
