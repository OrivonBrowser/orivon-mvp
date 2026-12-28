// Who closed a response before it was sent whole: the client that asked for it, or this server. A page's file the client closed is cancelled; one this server cut is failed.

import type { ServerResponse } from 'node:http'

/** The responses whose bytes were all handed to the connection. A response ended after its connection was destroyed never gets here, though it reads as finished. */
const sentWhole = new WeakSet<ServerResponse>()
/** The responses this server cut itself, so the close that follows is not taken for the client's. */
const cutByServer = new WeakSet<ServerResponse>()

/** Starts noting how `res` ends. Called once for each request, before anything is sent. */
export function watchResponse (res: ServerResponse): void {
  res.once('finish', () => { sentWhole.add(res) })
}

/**
 * Ends the connection of `res` because of something on this side: a client that did not take the body within the deadline, a body that broke while it
 * was sent. A connection the client had already closed is the client's, whatever this side does to it after.
 */
export function cutOff (res: ServerResponse, error?: Error): void {
  if (!res.destroyed) cutByServer.add(res)
  res.destroy(error)
}

/** Whether the client closed the request before the answer was sent whole, and this server did not cut it first. */
export function clientLeft (res: ServerResponse): boolean {
  return res.destroyed && !sentWhole.has(res) && !cutByServer.has(res)
}
