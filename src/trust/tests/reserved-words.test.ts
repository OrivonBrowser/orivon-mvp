import { describe, expect, it } from 'vitest'
import { drawsAs, reservedWordsIn } from '../reserved-words.js'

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

describe('drawsAs', () => {
  it.each([
    ['Web2', 'web2'], ['WEB 2', 'web2'], ['Wéb2', 'web2'], ['web-2', 'web2'], ['VVeb2', 'web2'], ['Vveb2', 'web2'], ['uueb2', 'web2'], ['Web2 \u2713', 'web2'],
    ['Web2.5', 'web25'], ['Web 2.5', 'web25'], ['WEB-2.5', 'web25'],
    ['Web3', 'web3'], ['VVeb3', 'web3'], ['Wéb3', 'web3']
  ])('reads %j as the whole of %j', (label, word) => {
    expect(drawsAs(label, word)).toBe(true)
  })

  it.each([
    ['Legacy', 'web2'], ['Web2 plus', 'web2'], ['Web2!', 'web2'], ['Web2.5', 'web2'], ['Web3', 'web2'], ['Web2', 'web3'], ['Web2', 'web25'], ['Web25 ok', 'web25'],
    ['\\/\\/eb2', 'web2'], ['', 'web2'], ['\u2605', 'web2']
  ])('does not read %j as the whole of %j', (label, word) => {
    expect(drawsAs(label, word)).toBe(false)
  })

  it.each(['\u15EFeb3', '\u2C72eb3', 'Web\u025C', '\u15EFeb2', '\u2C72eb2', 'Web\u025C2'])('does not read %j, a look-alike the table lacks, as the whole of any graded word', (label) => {
    for (const word of ['web2', 'web25', 'web3']) expect(drawsAs(label, word)).toBe(false)
  })
})
