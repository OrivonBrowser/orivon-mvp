// How a box that takes a whole number reads what a person typed, and says what it wants instead: the one place the daily-budget box of a question and the
// budget row of Settings agree, so a text one of them takes is a text the other takes, and a text one refuses is refused by the other.

/** Fifteen digits at most: a bigger number is not a budget anyone means, and stays exact as a JavaScript number. */
const DIGITS = /^\d{1,15}$/u
/** Thousands set apart by one mark, the same each time, in groups of three: `50,000`, `50.000`, `50 000`, `50'000`. */
const GROUPED = /^[1-9]\d{0,2}(?<mark>[,. '])\d{3}(?:\k<mark>\d{3})*$/u

/**
 * The whole number typed, or null for anything else. Digits, or digits whose thousands are set apart by one mark in groups of three: a comma, a dot,
 * a space or an apostrophe, because people write fifty thousand as `50,000`, `50.000`, `50 000` and `50'000`. A decimal (`1.5`, `1,5`), an exponent
 * (`5e4`), a sign, words and nothing at all are no number, and the number is not guessed.
 */
export function typedWholeNumber (text: string): number | null {
  const plain = text.trim().replace(/\s/gu, ' ').replace(/\u2019/gu, "'")
  const digits = GROUPED.test(plain) ? plain.replace(/[,. ']/gu, '') : plain
  return DIGITS.test(digits) ? Number(digits) : null
}

/** A number with its thousands set apart by commas, as every box shows it. */
export const groupedNumber = (value: number): string => value.toLocaleString('en-US')

/** What a box that holds something else says: the bounds, in words. */
export const wholeNumberWords = (min: number, max: number): string => `Enter a whole number from ${groupedNumber(min)} to ${groupedNumber(max)}.`
