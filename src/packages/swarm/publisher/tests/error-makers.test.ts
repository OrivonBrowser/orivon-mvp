import { afterEach, describe, expect, it } from 'vitest'
import { fail } from '../../../../broker/errors.js'
import { asOrivonError, beforeSending, bounded, codeOf, refused, sentNothing, unavailable, useErrorMakers } from '../words.js'

const brokerMakers = { refusal: (reason: string) => fail('invalid', reason), unavailable: (words: string) => fail('unavailable', words) }

afterEach(() => { useErrorMakers(brokerMakers) })

/** What a page's host makes: an error that carries no `code` of its own, which only its maker knows the meaning of. */
class HostError extends Error {}

describe('the errors a call ends with are made by what runs the publisher', () => {
  it('throws what the handed-in makers make, in their own shape, and keeps it as the call ends', () => {
    const made: string[] = []
    useErrorMakers({
      refusal: (reason) => { made.push(`refusal:${reason}`); return new HostError(reason) },
      unavailable: (words) => { made.push(`unavailable:${words}`); return new HostError(words) }
    })
    const refusal = (() => { try { return refused() } catch (error) { return error } })()
    const words = (() => { try { return unavailable('say this') } catch (error) { return error } })()
    expect(refusal).toBeInstanceOf(HostError)
    expect(words).toBeInstanceOf(HostError)
    expect(made).toEqual(['refusal:the request was refused', 'unavailable:say this'])
    expect(asOrivonError(refusal)).toBe(refusal)
    expect(asOrivonError(words)).toBe(words)
    expect(codeOf(refusal)).toBe('invalid')
    expect(codeOf(words)).toBe('unavailable')
  })

  it('ends a write that sent nothing as `unavailable` by the maker of `unsent`, and as the maker of `unavailable` makes it when none is handed in', async () => {
    useErrorMakers({ ...brokerMakers, unsent: (words) => Object.assign(new HostError(words), { unsent: true }) })
    const told = (() => { try { return sentNothing('nothing was sent') } catch (error) { return error } })()
    expect(told).toMatchObject({ unsent: true, message: 'nothing was sent' })
    expect(codeOf(told)).toBe('unavailable')
    expect(asOrivonError(told)).toBe(told)
    // A step that refuses with `unavailable` before anything is sent is told the same; any other error is left as it is.
    await expect(beforeSending(async () => await Promise.resolve().then(() => unavailable('no storage')))).rejects.toMatchObject({ unsent: true, message: 'no storage' })
    await expect(beforeSending(async () => await Promise.resolve().then(() => refused()))).rejects.toMatchObject({ code: 'invalid' })
    useErrorMakers(brokerMakers)
    expect(() => sentNothing('plain')).toThrowError(expect.objectContaining({ code: 'unavailable', message: 'plain' }))
  })

  it('keeps a bound the page reached a `limit`, which `sentNothing` never is', () => {
    useErrorMakers({ ...brokerMakers, limit: (words) => fail('limit', words) })
    expect(() => bounded('the most it may')).toThrowError(expect.objectContaining({ code: 'limit' }))
  })

  it('ends an error that was not made here as `unavailable` with fixed words, never with what the host said', () => {
    const ended = asOrivonError(new TypeError('a secret path /home/x'))
    expect(codeOf(ended)).toBe('unavailable')
    expect(ended.message).not.toContain('/home/x')
    expect(codeOf(asOrivonError('not even an error'))).toBe('unavailable')
  })
})
