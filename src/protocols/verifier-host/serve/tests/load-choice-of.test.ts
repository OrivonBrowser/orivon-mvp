import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { choiceKey, choiceOfRequest, loadChoiceOf } from '../load-choice-of.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { SWARM_ROW } from './ipfs-row.test-helpers.js'

const request = (headers: Record<string, string>): IncomingMessage => ({ headers } as unknown as IncomingMessage)

describe("the person's choice a request carries", () => {
  it('is the row and the cross-check the shell stamped', () => {
    expect(loadChoiceOf(request({ 'x-orivon-load-from': SWARM_ROW, 'x-orivon-cross-check': '1' }))).toEqual({ from: SWARM_ROW, crossCheck: true })
    expect(loadChoiceOf(request({ 'x-orivon-load-from': 'https' }))).toEqual({ from: 'https', crossCheck: false })
    expect(loadChoiceOf(request({ 'x-orivon-cross-check': '1' }))).toEqual({ crossCheck: true })
  })

  it('is the id of an installed source too, a row the registry holds beside the built-in ones', () => {
    expect(loadChoiceOf(request({ 'x-orivon-load-from': 'https://source.example#mirror' }))).toEqual({ from: 'https://source.example#mirror', crossCheck: false })
    expect(choiceOfRequest({ loadFrom: 'https://source.example#mirror' })).toEqual({ from: 'https://source.example#mirror', crossCheck: false })
  })

  it('is no choice for a request that carries none', () => {
    expect(loadChoiceOf(request({}))).toEqual({ crossCheck: false })
  })

  it('holds the site back from sources nothing can check over the transports the shell stamped, and for no other value', () => {
    expect(loadChoiceOf(request({ 'x-orivon-hold-unchecked': 'https' }))).toEqual({ crossCheck: false, holdUnchecked: ['https'] })
    expect(loadChoiceOf(request({ 'x-orivon-hold-unchecked': 'http' }))).toEqual({ crossCheck: false, holdUnchecked: ['http'] })
    expect(loadChoiceOf(request({ 'x-orivon-hold-unchecked': 'https,http' }))).toEqual({ crossCheck: false, holdUnchecked: ['https', 'http'] })
    expect(loadChoiceOf(request({ 'x-orivon-hold-unchecked': 'node' }))).toEqual({ crossCheck: false, holdUnchecked: ['node'] })
    expect(loadChoiceOf(request({ 'x-orivon-hold-unchecked': 'https,http,node' }))).toEqual({ crossCheck: false, holdUnchecked: ['https', 'http', 'node'] })
    for (const forged of ['true', '0', 'yes', '', '1', '1 ', ' https', 'HTTPS', 'http,https', 'https,https', 'https,', 'https, http', 'ftp', 'https,ftp', 'node,https', 'Node']) expect(loadChoiceOf(request({ 'x-orivon-hold-unchecked': forged })), forged).toEqual({ crossCheck: false })
  })

  it('marks a site that keeps data only for the value 1 the shell stamps', () => {
    expect(loadChoiceOf(request({ 'x-orivon-site-data': '1' }))).toEqual({ crossCheck: false, holdsSiteData: true })
    for (const forged of ['true', '0', 'yes', '', '1 ', ' 1', '11']) expect(loadChoiceOf(request({ 'x-orivon-site-data': forged })), forged).toEqual({ crossCheck: false })
  })

  it('is in the scope of a scheme only for a token of the shape the shell stamps, and keeps the mount apart from every other', () => {
    const token = 'abcDEF_-123abcDEF_-123'
    expect(loadChoiceOf(request({ 'x-orivon-protocol-scope': token }))).toEqual({ crossCheck: false, scope: token })
    for (const forged of ['', 'short', `${token}x`, `${token.slice(1)}`, 'abcDEF_-123abcDEF_-12!', ' abcDEF_-123abcDEF_-123']) expect(loadChoiceOf(request({ 'x-orivon-protocol-scope': forged })), forged).toEqual({ crossCheck: false })
    expect(choiceKey({ crossCheck: false, scope: token })).not.toBe(choiceKey({ crossCheck: false }))
    expect(choiceKey({ crossCheck: false, scope: token })).not.toBe(choiceKey({ crossCheck: false, scope: 'ZZZDEF_-123abcDEF_-123' }))
  })

  it('is in the scope a read of the shell names, for a token of the same shape alone', () => {
    const token = 'abcDEF_-123abcDEF_-123'
    expect(choiceOfRequest({ scope: token })).toEqual({ crossCheck: false, scope: token })
    for (const forged of ['', 'short', `${token}x`, 'abcDEF_-123abcDEF_-12!']) expect(choiceOfRequest({ scope: forged }), forged).toEqual({ crossCheck: false })
    expect(choiceKey(choiceOfRequest({ scope: token }))).toBe(choiceKey(loadChoiceOf(request({ 'x-orivon-protocol-scope': token }))))
  })

  it('is no choice for a value that is not exactly what the shell stamps', () => {
    for (const forged of [NODE_ROW_ID.toUpperCase(), 'my-server', `${NODE_ROW_ID},https`, '', ` ${NODE_ROW_ID}`]) expect(loadChoiceOf(request({ 'x-orivon-load-from': forged })), forged).toEqual({ crossCheck: false })
    for (const forged of ['true', '0', 'yes', '', '1 ']) expect(loadChoiceOf(request({ 'x-orivon-cross-check': forged })), forged).toEqual({ crossCheck: false })
  })
})

describe("the person's choice a request of the shell carries", () => {
  it('is the row and the cross-check named, and no choice for anything else', () => {
    expect(choiceOfRequest({ loadFrom: GATEWAYS_ROW_ID, crossCheck: true })).toEqual({ from: GATEWAYS_ROW_ID, crossCheck: true })
    expect(choiceOfRequest({})).toEqual({ crossCheck: false })
    expect(choiceOfRequest({ loadFrom: 'elsewhere' })).toEqual({ crossCheck: false })
  })

  it('carries the hold over the transports it names, each once, https first, and over none that is not one', () => {
    expect(choiceOfRequest({ holdUnchecked: ['https', 'http'] })).toEqual({ crossCheck: false, holdUnchecked: ['https', 'http'] })
    expect(choiceOfRequest({ holdUnchecked: ['http'] })).toEqual({ crossCheck: false, holdUnchecked: ['http'] })
    expect(choiceOfRequest({ holdUnchecked: ['node', 'https'] })).toEqual({ crossCheck: false, holdUnchecked: ['https', 'node'] })
    expect(choiceOfRequest({ holdUnchecked: ['http', 'https', 'http'] })).toEqual({ crossCheck: false, holdUnchecked: ['https', 'http'] })
    expect(choiceOfRequest({ holdUnchecked: ['ftp', 'http', 7] as never })).toEqual({ crossCheck: false, holdUnchecked: ['http'] })
    for (const forged of [true, 'https', 1, null, false, [], ['ftp'], {}]) expect(choiceOfRequest({ holdUnchecked: forged as never }), JSON.stringify(forged)).toEqual({ crossCheck: false })
  })

  it('carries that the site keeps data only when it says so with true', () => {
    expect(choiceOfRequest({ holdsSiteData: true })).toEqual({ crossCheck: false, holdsSiteData: true })
    for (const forged of ['true', 1, null, false, {}, []]) expect(choiceOfRequest({ holdsSiteData: forged as never }), JSON.stringify(forged)).toEqual({ crossCheck: false })
  })

  it('is held to the record named, and to none that is not a record type', () => {
    expect(choiceOfRequest({ only: 'contenthash' })).toEqual({ crossCheck: false, only: 'contenthash' })
    expect(choiceOfRequest({ loadFrom: SWARM_ROW, only: 'ipfs' })).toEqual({ from: SWARM_ROW, crossCheck: false, only: 'ipfs' })
    for (const forged of ['IPFS', 'content.ipfs', '', 5, null]) expect(choiceOfRequest({ only: forged }), String(forged)).toEqual({ crossCheck: false })
  })
})

describe('the key a choice names a mount by', () => {
  it('differs for every choice, and is the same for the same one', () => {
    const keys = [{ crossCheck: false }, { from: 'https', crossCheck: false }, { from: NODE_ROW_ID, crossCheck: false }, { crossCheck: true }, { from: 'https', crossCheck: true }, { crossCheck: false, only: 'ipfs' as const }, { crossCheck: false, only: 'contenthash' as const }, { from: 'https', crossCheck: false, only: 'ipfs' as const }, { crossCheck: false, holdUnchecked: ['https'] as const }, { crossCheck: false, holdUnchecked: ['http'] as const }, { crossCheck: false, holdUnchecked: ['https', 'http'] as const }, { from: 'https', crossCheck: false, holdUnchecked: ['https', 'http'] as const }, { crossCheck: false, only: 'ipfs' as const, holdUnchecked: ['https', 'http'] as const }, { crossCheck: false, holdsSiteData: true as const }, { from: 'http', crossCheck: false, holdsSiteData: true as const }, { crossCheck: false, holdUnchecked: ['http'] as const, holdsSiteData: true as const }].map(choiceKey)
    expect(new Set(keys).size).toBe(keys.length)
    expect(choiceKey({ from: 'https', crossCheck: true })).toBe(choiceKey({ from: 'https', crossCheck: true }))
  })
})
