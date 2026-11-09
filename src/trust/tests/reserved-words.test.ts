import { describe, expect, it } from 'vitest'
import { reservedWordsIn } from '../reserved-words.js'

describe('reservedWordsIn', () => {
  it.each([
    ['Web2', ['web2']],
    ['Web2.5', ['web25']],
    ['WEB3', ['web3']],
    ['Web?', ['web?']],
    ['Unprotected', ['unprotected']],
    ['Warning', ['warning']],
    ['Safe!', ['!']],
    ['Web 3', ['web3']],
    ['web-3', ['web3']],
    ['W.E.B 2.5', ['web25']],
    ['Wéb3', ['web3']],
    ['Ｗｅｂ３', ['web3']],
    ['Not unprotected', ['unprotected']],
    ['Web3 warning', ['web3', 'warning']],
    ['Web2 Web3', ['web2', 'web3']],
    ['\u051C\u0415\u0412' + '3', ['web3']],
    ['\u051C\u0395\u0392' + '3', ['web3']],
    ['\u13D4\u13AC\u13F4' + '3', ['web3']],
    ['Web\u01B7', ['web3']],
    ['Web\u2010' + '3', ['web3']],
    ['Web\u2011' + '3', ['web3']],
    ['Web\u2013' + '3', ['web3']],
    ['Web\u2212' + '3', ['web3']],
    ['Web/3', ['web3']],
    ['\u2757', ['!']],
    ['\u01C3', ['!']],
    ['\uA4EA' + 'eb3', ['web3']],
    ['\u0561' + 'eb3', ['web3']],
    ['Web\u0969', ['web3']],
    ['\uA4EA\uA4F0\uA4D0' + '2', ['web2']],
    ['Safe\u2D51', ['!']],
    ['Unpr0tected', ['unprotected']],
    ['\u054D' + 'nprotected', ['unprotected']],
    ['WARNING', ['warning']],
    ['\uFF37\uFF45\uFF42\uFF13', ['web3']],
    ['VVeb3', ['web3']],
    ['VVEB3', ['web3']],
    ['Vveb3', ['web3']],
    ['vVeb3', ['web3']],
    ['V V eb3', ['web3']],
    ['uueb3', ['web3']],
    ['\\/\\/eb3', ['web3']],
    ['\\X/eb3', ['web3']],
    ['\\^/eb3', ['web3']],
    ['\u0474\u0474eb3', ['web3']],
    ['\u03BD\u03BDeb2.5', ['web25']],
    ['VVeb2', ['web2']],
    ['VVeb?', ['web?']],
    ['Waming', ['warning']],
    ['WAMING', ['warning']],
    ['VVarning', ['warning']],
    ['Warriing', ['warning']],
    ['\\/\\/arning', ['warning']],
    ['War|\\|ing', ['warning']],
    ['U|\\|protected', ['unprotected']],
    ['|_|nprotected', ['unprotected']],
    ['Uriprotected', ['unprotected']],
    ['UnprotecteCI', ['unprotected']],
    ['Unprotectecl', ['unprotected']],
    ['We|o3', ['web3']]
  ])('reads %j as %j', (label, words) => {
    expect(reservedWordsIn(label)).toEqual(words)
  })

  it.each(['Audited', 'Webby', 'Spider web', 'Trusted', 'Web', 'Wave 2', 'Webb3', 'Weh3', 'Warm', 'Clean', 'Verified', 'Governed', 'Curated', 'Vivid', 'Muuu'])('finds nothing in %j', (label) => {
    expect(reservedWordsIn(label)).toEqual([])
  })
})

describe('reservedWordsIn, a pair that spans a boundary', () => {
  it.each([['Uunprotected', ['unprotected']], ['UUnprotected', ['unprotected']], ['\\/Veb3', ['web3']], ['V\\/eb3', ['web3']], ['Wa/\\/\\ing', ['warning']], ['Warning', ['warning']]])('reads %j as %j', (label, words) => {
    expect(reservedWordsIn(label)).toEqual(words)
  })
})

describe('reservedWordsIn, the warning with a capital I beside a capital of another script', () => {
  it.each(['WARNING', 'WAR\u{1D6B4}ING', 'WAR\u2C9AING', 'W\u13AARNING', 'W\uAB7Arning', 'WARN\u0399NG', 'WAR\u039DING', 'Warn1ng'])('reads %j as the warning', (label) => {
    expect(reservedWordsIn(label)).toEqual(['warning'])
  })
})

describe('reservedWordsIn, a label whose characters each read right in a different case', () => {
  // A Greek capital nu reads as an n only as a capital, and a capital sho only as a lower-case letter reads as a p.
  it.each(['U\u039D\u03F7ROTECTED', 'UNPROTECTED', 'U\u039D\u03F7ROTECTEd'])('reads %j as Unprotected', (label) => {
    expect(reservedWordsIn(label)).toEqual(['unprotected'])
  })
})

describe('reservedWordsIn, a character that stands for a number or a mark', () => {
  it.each([
    ['Web\u2161', 'web2'], ['Web\u2162', 'web3'], ['Web\u2171', 'web2'], ['Web\u2172', 'web3'], ['Web III', 'web3'], ['Web II', 'web2'], ['WEB-III', 'web3'],
    ['Web\u2160\u2160\u2160', 'web3'], ['Web\u2777', 'web2'], ['Web\u2778', 'web3'], ['Web\u2781', 'web2'], ['Web\u278C', 'web3'], ['Web\u24F6', 'web2'], ['Web\u24F7', 'web3'],
    ['Web\u2476', 'web3'], ['Web\u2489', 'web2'], ['Web\u2462', 'web3']
  ])('reads %j as %j', (label, word) => {
    expect(reservedWordsIn(label)).toEqual([word])
  })

  it('reads Roman numerals for 2.5 as the Web2.5 mark', () => {
    expect(reservedWordsIn('Web \u2161.\u2164')).toEqual(['web25'])
  })

  // A numeral after Web counts as a word of its own, so its letters inside a longer word are the word's.
  it.each([
    ['Web Ill', 'web3'], ['Weblll', 'web3'], ['web iii', 'web3'], ['Web III Legacy', 'web3'], ['Web ll', 'web2'], ['Web II Vault', 'web2'],
    ['Web II.V', 'web25'], ['Web II V', 'web25'], ['Web Il.V', 'web25'], ['VVeb III', 'web3']
  ])('reads %j as %j, the numeral being a word of its own', (label, word) => {
    expect(reservedWordsIn(label)).toEqual([word])
  })

  it('reads the numeral and the exclamation mark after it as two words', () => {
    expect(reservedWordsIn('Web III!')).toEqual(['!', 'web3'])
  })

  it.each([
    'Web Lite', 'Web Link', 'Web Light', 'Weblink', 'Web Linux', 'Web Life', 'Web Live', 'Web Illusion', 'Cobweb Lily', 'Web Illinois', 'Web Livestock', 'Web Lilac', 'Web Ills'
  ])('leaves %j alone, the numeral being inside a longer word', (label) => {
    expect(reservedWordsIn(label)).toEqual([])
  })

  it.each(['Legacy', 'Proven', 'Audited', 'Classic', 'Orivon pick', 'Attila', 'Level 1', 'Ill', 'Wallet', 'Mill'])('leaves the ordinary label %j alone', (label) => {
    expect(reservedWordsIn(label)).toEqual([])
  })

  it.each(['Web\u203D', 'Web\u2E2E', 'Web\u00BF', 'Web\u1367', 'Web\u2370', 'Web \u2370'])('reads %j as Web?', (label) => {
    expect(reservedWordsIn(label)).toEqual(['web?'])
  })

  it.each([['\u26A0', ['!']], ['\u26A0\uFE0F', ['!']], ['Legacy \u26A0', ['!']]])('reads %j as the warning\'s mark', (label, words) => {
    expect(reservedWordsIn(label)).toEqual(words)
  })

  it.each(['Web1', 'Web \u2160', 'Web \u2163', 'Web 25', 'Web \u2465', 'Webinar', 'Wellness'])('leaves %j alone', (label) => {
    expect(reservedWordsIn(label)).toEqual(label === 'Web 25' ? ['web25'] : [])
  })
})

describe('reservedWordsIn, the look-alikes Unicode\'s table lacks, and the numbers spelled out', () => {
  // The limit README.md's Design notes names: a letter that draws as the W or the 3 of Web3 and that UTS #39 does not map to it is not found.
  it.each(['\u15EFeb3', '\u2C72eb3', 'Web\u025C'])('finds nothing in %j', (label) => {
    expect(reservedWordsIn(label)).toEqual([])
  })

  it.each(['Web Three', 'Web Two', 'Webthree', 'Web Twenty-five'])('finds nothing in %j, a number spelled out', (label) => {
    expect(reservedWordsIn(label)).toEqual([])
  })
})

describe('reservedWordsIn, the cap on the characters whose case is tried both ways', () => {
  // Only the first eight characters (after NFKD) that read differently in capitals and in lower case are tried both ways: the Turned M
  // and the tone six after them are read as sent, so the label is found with seven capital I's before them and not with eight.
  // NFKD writes the Roman numeral VIII with three capital I's, so three of those numerals take nine places.
  const tail = '\u019Ce\u01843'

  it('finds Web3 with seven capital I\'s in front of the look-alikes', () => {
    expect(reservedWordsIn(`${'I'.repeat(7)}${tail}`)).toEqual(['web3'])
  })

  it.each([`${'I'.repeat(8)}${tail}`, `\u2167\u2167\u2167${tail}`])('finds nothing in %j, past the cap', (label) => {
    expect(reservedWordsIn(label)).toEqual([])
  })
})
