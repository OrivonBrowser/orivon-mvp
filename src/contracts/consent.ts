// Transcribed from docs/architecture/capability-api.md's "Manifest" section.
//
// consent.ts - What an app says about being granted only part of what it asks

/**
 * Whether this app's code copes with holding only part of the capabilities it
 * declares. The person chooses either way: the install question has one switch
 * per capability for every app. See `Manifest.consentGranularity`, which is
 * where the default-when-absent and the reason the app (not Orivon) declares it
 * are argued.
 */
export type ConsentGranularity =
  /**
   * The app asked for its capabilities together, and its code may break
   * without one of them. The install question and the key popup warn that
   * turning one off may break it, and a person can still keep a subset, so
   * the app can run holding part of what it declared. It finds out what it
   * holds from `orivon.app.grants()`.
   */
  | 'all-or-nothing'
  /**
   * Each declared capability is its own decision, and the app handles a
   * refused one: no warning shows when a switch is off. The app finds out
   * what it actually got from `orivon.app.grants()`, which may report less
   * than its manifest declared.
   */
  | 'per-capability'
