import { describe, expect, it } from 'vitest'
import { CANNOT_KEEP_WORDS, KEEP_PAGE_WORDS, NODE_BUSY_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NOT_ON_NETWORK_WORDS, NO_NODE_WORDS, NO_WAY_WORDS, PAUSED_WORDS, PORT_TAKEN_WORDS, SPACE_FULL_WORDS, keepWordsOf, lacksWords } from '../keep-words.js'
import { MAX_CONDITION_WORDS } from '../../../../integrations/condition-report.js'

describe('the sentences that send a person to a control', () => {
  it('fit a condition\'s words, and name Integrations, where the controls are', () => {
    for (const words of [NO_WAY_WORDS, PAUSED_WORDS, NODE_DOWN_WORDS]) {
      expect(words.length).toBeLessThanOrEqual(MAX_CONDITION_WORDS)
      expect(words).toContain('Integrations')
    }
  })
})

describe('the words a page may be told of the node that keeps its folders', () => {
  it('are the ten of the set, and the node page tells eight of them as its reason', () => {
    for (const words of [NO_NODE_WORDS, PORT_TAKEN_WORDS, SPACE_FULL_WORDS, NOT_ON_NETWORK_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NODE_BUSY_WORDS, CANNOT_KEEP_WORDS]) expect(keepWordsOf(words)).toBe(words)
    expect(KEEP_PAGE_WORDS).toEqual([NO_WAY_WORDS, PAUSED_WORDS, NO_NODE_WORDS, PORT_TAKEN_WORDS, NODE_DOWN_WORDS, SPACE_FULL_WORDS, NOT_ON_NETWORK_WORDS, NODE_FAULT_WORDS, NODE_BUSY_WORDS, CANNOT_KEEP_WORDS])
  })

  it('tell a fault of this computer, a node busy with other content and content the node cannot check apart from one another and from content the network lacks', () => {
    expect(new Set([NODE_FAULT_WORDS, NODE_BUSY_WORDS, CANNOT_KEEP_WORDS, NOT_ON_NETWORK_WORDS, NODE_DOWN_WORDS]).size).toBe(5)
    expect(NODE_BUSY_WORDS).toContain('ask again when it is done')
    expect(NODE_FAULT_WORDS).toContain('not of the network')
  })

  it('leave the two the node page says of its own switches out of what a host reason may carry', () => {
    expect(keepWordsOf(NO_WAY_WORDS)).toBeUndefined()
    expect(keepWordsOf(PAUSED_WORDS)).toBeUndefined()
  })

  it('tell only the beginning of a reason that begins with those of a node that is down, never its detail', () => {
    expect(keepWordsOf(`${NODE_DOWN_WORDS}: connect ECONNREFUSED 127.0.0.1:4001`)).toBe(NODE_DOWN_WORDS)
  })

  it('tell nothing of any other reason, of the words of a node that lacks a feature or of the words with more after them', () => {
    expect(keepWordsOf('the node answered 503 to the list')).toBeUndefined()
    expect(keepWordsOf(lacksWords('provide'))).toBeUndefined()
    expect(keepWordsOf(`${SPACE_FULL_WORDS} (97%)`)).toBeUndefined()
    expect(keepWordsOf('')).toBeUndefined()
  })

  it('name what a node lacks, for each feature a request needs, apart from one another', () => {
    const lacks = (['add', 'pin', 'car', 'provide', 'ipns', 'sealed-keys'] as const).map(lacksWords)
    expect(new Set(lacks).size).toBe(6)
    expect(lacksWords('provide')).toContain('announce content')
  })

  it('name a node that cannot answer a name\'s publish before it has finished', () => {
    expect(lacksWords('ipns-publish-background')).toContain('answer a publish before it has finished')
    expect(lacksWords('ipns-publish-background')).not.toBe(lacksWords('ipns-put-background'))
  })
})
