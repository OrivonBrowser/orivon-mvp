import { describe, expect, it } from 'vitest'
import { certificateDates, wrongDateReason } from '../cert-dates.js'

const refused = new Error('net::ERR_CERT_DATE_INVALID')
const answering = (failures: Record<string, Error>) => async (url: string): Promise<Response> => {
  const failure = failures[new URL(url).origin]
  if (failure !== undefined) throw failure
  return new Response('')
}

describe('certificateDates', () => {
  it('names the date only when two servers are refused for their certificates\' dates', async () => {
    const dates = certificateDates()
    const fetch = dates.watch(answering({ 'https://a.example': refused, 'https://b.example': refused }))
    await expect(fetch('https://a.example/x')).rejects.toBe(refused)
    await expect(fetch('https://a.example/y')).rejects.toBe(refused)
    expect(dates.dateLooksWrong()).toBe(false)
    await expect(fetch('https://b.example/x')).rejects.toBe(refused)
    expect(dates.dateLooksWrong()).toBe(true)
  })

  it('counts no other failure, and forgets a server that answers again', async () => {
    const dates = certificateDates()
    const failures: Record<string, Error> = { 'https://a.example': refused, 'https://b.example': new Error('net::ERR_CERT_AUTHORITY_INVALID') }
    const fetch = dates.watch(answering(failures))
    await expect(fetch('https://a.example/')).rejects.toThrow()
    await expect(fetch('https://b.example/')).rejects.toThrow()
    expect(dates.dateLooksWrong()).toBe(false)
    failures['https://b.example'] = refused
    delete failures['https://a.example']
    await fetch('https://a.example/')
    await expect(fetch('https://b.example/')).rejects.toThrow()
    expect(dates.dateLooksWrong()).toBe(false)
  })

  it('names a program in the servers\' place only when two are refused as signed by nobody trusted', async () => {
    const dates = certificateDates()
    const stranger = new Error('net::ERR_CERT_AUTHORITY_INVALID')
    const fetch = dates.watch(answering({ 'https://a.example': stranger, 'https://b.example': stranger }))
    await expect(fetch('https://a.example/')).rejects.toBe(stranger)
    expect(dates.signerUntrusted()).toBe(false)
    await expect(fetch('https://b.example/')).rejects.toBe(stranger)
    expect(dates.signerUntrusted()).toBe(true)
    expect(dates.dateLooksWrong()).toBe(false)
  })

  it('says the date the computer shows', () => {
    expect(wrongDateReason(new Date(2026, 0, 5, 12))).toContain("this computer's date looks wrong (it says 5 January 2026)")
  })
})
