/// <reference types="vite/client" />

/** Public Firebase settings, or null when this build has no accounts. */
declare const __FIREBASE__: {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
} | null
/** True only in the test build, which talks to a local stand-in for Firebase. */
declare const __EMULATOR__: boolean
/** True for the website, false for the single-file desktop page. */
declare const __WEB__: boolean

/** Build identity for the local detection rules and trained weights. */
declare const __DETECTOR__: string
