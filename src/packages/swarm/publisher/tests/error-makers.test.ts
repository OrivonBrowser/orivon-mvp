import { afterEach, describe, expect, it } from 'vitest'
import { fail } from '../../../../broker/errors.js'
import { asOrivonError, codeOf, declined, refused, unavailable, useErrorMakers } from '../words.js'

const brokerMakers = { refusal: (reason: string) => fail('invalid', reason), unavailable: (words: string) => fail('unavailable', words), denied: (words: string) => fail('denied', words) }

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

  it('makes a person\'s no a refusal in the same words where the makers cannot say denied, and denied where they can', () => {
    useErrorMakers({ refusal: (reason) => new HostError(`refusal ${reason}`), unavailable: (words) => new HostError(words) })
    expect(() => declined('said no')).toThrow('refusal said no')
    useErrorMakers(brokerMakers)
    try { declined('said no') } catch (error) { expect(codeOf(error)).toBe('denied') }
  })

  it('ends an error that was not made here as `unavailable` with fixed words, never with what the host said', () => {
    const ended = asOrivonError(new TypeError('a secret path /home/x'))
    expect(codeOf(ended)).toBe('unavailable')
    expect(ended.message).not.toContain('/home/x')
    expect(codeOf(asOrivonError('not even an error'))).toBe('unavailable')
  })
})
