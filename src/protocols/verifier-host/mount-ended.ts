// A read of a mount main no longer holds: the caller mounts the content again and reads once more.

/** `refusal` is what the read ends with when a second mount is refused too. */
export class MountEnded extends Error {
  constructor (readonly refusal: Error) {
    super(refusal.message)
  }
}
