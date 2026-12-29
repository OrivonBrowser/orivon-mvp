/** Spellings of a derivation path that every reader of a path must refuse; the key layer's parser is fed the same list. */
export const REFUSED_PATH_SPELLINGS: readonly string[] = [
  '',
  ' ',
  'M/44\'/60\'/0\'/0/0',
  'm/',
  'm//',
  'm/44\'//60\'',
  'm/44\'/60\'/',
  ' m/44\'/60\'',
  'm/44\'/60\' ',
  'm/44\' /60\'',
  'm/044\'/60\'/0\'/0/0',
  'm/44\'/60\'/0\'/0/00',
  'm/44h/60h/0h/0/0',
  'm/44\'\'/60\'',
  'm/-1',
  'm/+1',
  'm/1e3',
  'm/0x10',
  'm/1.5',
  'm/١٢',
  'm/44\'/60\'/0\'/0/2147483648',
  'm/2147483692/0',
  'm/2147483648\'',
  'm/99999999999999999999',
  'm/{0}',
  'm/{*}',
  'm/{0-*}',
  `m${'/1'.repeat(256)}`
]

/** Spellings that are one path each, and what they denote. */
export const READ_PATH_SPELLINGS: ReadonlyArray<readonly [string, ReadonlyArray<readonly [number, boolean]>]> = [
  ['m', []],
  ['m/0', [[0, false]]],
  ['m/44\'/60\'/0\'/0/5', [[44, true], [60, true], [0, true], [0, false], [5, false]]],
  ['m/2147483647', [[2147483647, false]]],
  ['m/2147483647\'', [[2147483647, true]]],
  [`m${'/1'.repeat(255)}`, Array.from({ length: 255 }, () => [1, false] as const)]
]
