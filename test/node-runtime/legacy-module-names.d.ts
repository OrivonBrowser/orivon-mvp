// The specifiers Node keeps for what it was before its modules were public (`sys`, and the underscore-prefixed `_http_*`,
// `_stream_*` and `_tls_*`), which @types/node does not declare. ./small-modules-entry.ts imports each to hold the shim to the
// object Node hands out under that name; the shape of what comes back is the entry's to check, so each is declared with no type.
declare module 'sys'
declare module '_http_agent'
declare module '_http_client'
declare module '_http_common'
declare module '_http_incoming'
declare module '_http_outgoing'
declare module '_http_server'
declare module '_stream_duplex'
declare module '_stream_passthrough'
declare module '_stream_readable'
declare module '_stream_transform'
declare module '_stream_writable'
declare module '_tls_common'
declare module '_tls_wrap'
