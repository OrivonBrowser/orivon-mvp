// How words that are not the person's join a bug report: read as plain lines and quoted line by line, so none can pass for the marks around them.

/** A kind of line break other than `\n`: a reader that breaks lines on it would find a line that `quoted` did not prefix. */
const OTHER_BREAKS = /\r\n|[\r\u0085\u2028\u2029\v\f]/g
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g

/** The words with every kind of line break read as `\n` and no other control character left (a tab stays), so the lines `quoted` sees are the lines any reader sees. */
export const plainLines = (text: string): string => text.replace(OTHER_BREAKS, '\n').replace(CONTROLS, '')

/** Each line of `text` after a `> `, so none begins like a mark. */
export const quoted = (text: string): string => text.split('\n').map((line) => `> ${line}`).join('\n')
