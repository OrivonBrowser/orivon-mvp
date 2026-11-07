// The characters that draw as nothing or as a blank, so that text made of them can hide the words around it or push them out of sight.
// Every place that shows text a site or an Account chose builds the class it needs from this one definition.

/**
 * The body of a regular-expression class (for the `u` flag): control (Cc), format (Cf: zero-width and bidirectional marks), line and paragraph
 * separators (Zl, Zp), private-use and unassigned code points (Co, Cn: a font may draw them as nothing), the characters that draw as nothing
 * whatever their category (Default_Ignorable_Code_Point: U+034F, the variation selectors, and the Hangul fillers U+115F, U+1160, U+3164 and
 * U+FFA0, which a text shaper still draws with a width), and the Braille blank U+2800, a symbol that draws as an empty cell. White space is not
 * here: the Unicode White_Space characters are the ones `\s` names.
 */
export const HIDDEN_CHARACTERS = String.raw`\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\u2800`
