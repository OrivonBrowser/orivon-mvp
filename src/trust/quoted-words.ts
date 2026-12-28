// An integration's own words, quoted inside a sentence of the browser's. Pure; pages and main import it.

/** Every mark that reads as a double quotation mark. */
const DOUBLE_QUOTES = /["\u00ab\u00bb\u02ba\u02dd\u02ee\u201c-\u201f\u2033\u2036\u275d\u275e\u301d-\u301f\uff02]/g

/** `words` between double quotation marks, with any mark of theirs written as a single one, so nothing in them reads as the end of the quotation. */
export const quotedWords = (words: string): string => `"${words.replace(DOUBLE_QUOTES, '\'')}"`
