import { describe, expect, it } from 'vitest'
import { riskOfCall } from '../call-risk.js'
import type { CallReading, CallRisk, CallRiskFacts, ProviderAnswer } from '../call-risk.js'
import type { ScreeningRisk } from '../levels.js'

type Explained = Extract<CallReading, { kind: 'explained' }>
const explained: Explained = { kind: 'explained', explainers: 1, movesValue: false, grantsPower: false, unknownKey: false, hidden: false }

/** One provider that judged the contract and explains the function, at level 3, with no flag, and a call that sends no coin: the facts of the lowest risk. */
const FACTS: CallRiskFacts = { providers: ['judged'], reading: explained, level: 3, sendsCoin: false }
const facts = (over: Partial<CallRiskFacts>): CallRiskFacts => ({ ...FACTS, ...over })
const two = (...answers: ProviderAnswer[]): Pick<CallRiskFacts, 'providers'> => ({ providers: answers })
const read = (over: Partial<Explained> = {}): Pick<CallRiskFacts, 'reading'> => ({ reading: { ...explained, ...over } })

const rule = (over: Partial<CallRiskFacts>, base: ScreeningRisk = 'high'): CallRisk => riskOfCall(base, facts(over))

describe('the risk of a call a provider explains', () => {
  describe('Low', () => {
    it('is the label when the one provider agrees with itself, nothing is flagged, the level is 3 and the data decoded', () => {
      expect(rule({})).toEqual({ risk: 'low', row: 'agreed' })
    })

    it('is the label for a higher level, and when two providers agree', () => {
      expect(rule({ level: 5 })).toEqual({ risk: 'low', row: 'agreed' })
      expect(rule({ ...two('judged', 'judged'), ...read({ explainers: 2 }) })).toEqual({ risk: 'low', row: 'agreed' })
    })
  })

  describe('Medium', () => {
    it('is the label when the providers agree and one of them says the call moves value', () => {
      expect(rule(read({ movesValue: true }))).toEqual({ risk: 'medium', row: 'flag' })
    })

    it('is the label when they agree and one says the call grants power', () => {
      expect(rule(read({ grantsPower: true }))).toEqual({ risk: 'medium', row: 'flag' })
    })

    it('is the label when the transaction itself sends coin, whatever the providers say', () => {
      expect(rule({ sendsCoin: true })).toEqual({ risk: 'medium', row: 'flag' })
    })

    it('is the label when they agree, nothing is flagged and the level is 2', () => {
      expect(rule({ level: 2 })).toEqual({ risk: 'medium', row: 'level-2' })
    })

    it('is the label when a function entry holds a key the reader does not know, so a flag added later is never ignored into Low', () => {
      expect(rule(read({ unknownKey: true }))).toEqual({ risk: 'medium', row: 'unknown-key' })
    })

    it('names the flag first when several rows would set it', () => {
      expect(rule({ level: 2, sendsCoin: true, ...read({ unknownKey: true }) })).toEqual({ risk: 'medium', row: 'flag' })
      expect(rule({ level: 2, ...read({ unknownKey: true }) })).toEqual({ risk: 'medium', row: 'level-2' })
    })
  })

  describe('High', () => {
    it('is the label when a provider is still being asked', () => {
      expect(rule({ ...two('judged', 'asking'), ...read({ explainers: 2 }) })).toEqual({ risk: 'high', row: 'pending' })
    })

    it('is the label when a provider could not be reached', () => {
      expect(rule({ ...two('judged', 'no-answer'), ...read({ explainers: 1 }) })).toEqual({ risk: 'high', row: 'unreachable' })
    })

    it('is the label when a provider has no score for the contract', () => {
      expect(rule({ ...two('judged', 'not-judged'), ...read({ explainers: 1 }) })).toEqual({ risk: 'high', row: 'not-judged' })
    })

    it('is the label when a provider that judged the contract does not explain the function', () => {
      expect(rule({ ...two('judged', 'judged'), ...read({ explainers: 1 }) })).toEqual({ risk: 'high', row: 'some-silent' })
    })

    it('is the label when the providers name different signatures for the function', () => {
      expect(rule({ ...two('judged', 'judged'), reading: { kind: 'disagree' } })).toEqual({ risk: 'high', row: 'disagree' })
    })

    it('is the label when the data does not decode with the signature', () => {
      expect(rule({ reading: { kind: 'no-fit' } })).toEqual({ risk: 'high', row: 'no-fit' })
    })

    it('is the label when nobody explains the function', () => {
      expect(rule({ reading: { kind: 'none' } })).toEqual({ risk: 'high', row: 'nobody-explains' })
    })

    it('is the label when no provider is on', () => {
      expect(rule({ providers: [], reading: { kind: 'none' }, level: null })).toEqual({ risk: 'high', row: 'no-provider' })
    })

    it('is the label at level 1, or when the contract has no level', () => {
      expect(rule({ level: 1 })).toEqual({ risk: 'high', row: 'level-low' })
      expect(rule({ level: null })).toEqual({ risk: 'high', row: 'level-low' })
    })

    it('stays High whatever the flags say, when the agreement is not there', () => {
      expect(rule({ ...two('judged', 'asking'), ...read({ explainers: 2 }) })).toMatchObject({ risk: 'high' })
      expect(rule({ level: 1, sendsCoin: true })).toMatchObject({ risk: 'high' })
    })
  })

  describe('the floor', () => {
    it('keeps a risk above High, whatever the providers say', () => {
      expect(rule({}, 'severe')).toEqual({ risk: 'severe', row: 'floor' })
    })

    it('never lifts a risk Orivon rated lower', () => {
      expect(rule({ providers: [], reading: { kind: 'none' }, level: null }, 'medium')).toEqual({ risk: 'medium', row: 'floor' })
    })
  })
})
