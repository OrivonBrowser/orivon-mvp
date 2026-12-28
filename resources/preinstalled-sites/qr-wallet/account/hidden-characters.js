// The characters a person cannot see, which can hide the words around them or push them out of sight: controls, format characters
// (zero-width and direction marks), line and paragraph separators, private-use and unassigned code points (a font may draw them as
// nothing), whatever else draws as nothing by default, and the blank Braille cell. It is the class the Orivon browser uses. The tab and
// the line feed are not in it: they are the white space a text is written with.

/** Global, for `replace`. */
export const HIDDEN_CHARACTERS = /(?![\t\n])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\u2800]/gu
