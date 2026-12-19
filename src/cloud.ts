import { initializeApp } from 'firebase/app'
import {
  GoogleAuthProvider,
  EmailAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  deleteUser,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth'
import {
  Bytes,
  Timestamp,
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore/lite'
import { cleanSettings, cleanTrial } from './backup'
import { pack, unpack } from './pack'
import type { Cursor, Profile, Remote, Row } from './sync'

// Loaded only after someone opens the account window or has signed in before,
// so visitors without an account never contact Google.
const app = initializeApp(__FIREBASE__!)
const auth = initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence],
  popupRedirectResolver: browserPopupRedirectResolver,
})
const db = getFirestore(app)
if (__EMULATOR__) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
}

export interface Account {
  uid: string
  email: string
  verified: boolean
  password: boolean // signs in with a password, not only with Google
}
const describe = (user: User): Account => ({
  uid: user.uid,
  email: user.email ?? 'your account',
  verified: user.emailVerified,
  password: user.providerData.some((p) => p.providerId === EmailAuthProvider.PROVIDER_ID),
})

const messages: Record<string, string> = {
  'auth/invalid-credential': 'That email and password do not match an account.',
  'auth/user-not-found': 'That email and password do not match an account.',
  'auth/wrong-password': 'That email and password do not match an account.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/missing-password': 'Enter your password.',
  'auth/email-already-in-use':
    'An account with this email already exists. Sign in instead, or use Google if you joined with it.',
  'auth/weak-password': 'Use a longer password, with at least 8 characters.',
  'auth/password-does-not-meet-requirements': 'Use a longer password that mixes letters and numbers.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes or reset your password.',
  'auth/network-request-failed': 'No connection. Check your internet and try again.',
  'auth/popup-blocked':
    'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
  'auth/user-disabled': 'This account has been disabled.',
  'auth/user-mismatch': 'That is a different Google account. Choose the one you signed in with.',
  'auth/unauthorized-domain': 'Google sign-in is not set up for this web address yet.',
  'auth/operation-not-allowed': 'This way of signing in is not set up yet.',
}
const codeOf = (error: unknown) =>
  typeof error === 'object' && error && 'code' in error ? String(error.code) : ''

/** Closing the Google window is a choice, not a problem to report. */
export const dismissed = (error: unknown) =>
  ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'].includes(
    codeOf(error),
  )
export const explain = (error: unknown) =>
  messages[codeOf(error)] ?? 'Something went wrong. Check your connection and try again.'

export const watchAccount = (change: (account?: Account) => void) =>
  onAuthStateChanged(auth, (user) => change(user ? describe(user) : undefined))

export async function signUp(email: string, password: string) {
  const { user } = await createUserWithEmailAndPassword(auth, email, password)
  // The account works either way. A failed email can be sent again later.
  await sendEmailVerification(user).catch(() => {})
}
export const signIn = (email: string, password: string) =>
  signInWithEmailAndPassword(auth, email, password)
export function signInWithGoogle() {
  const provider = new GoogleAuthProvider()
  // Let people on a shared computer choose which account to use.
  provider.setCustomParameters({ prompt: 'select_account' })
  return signInWithPopup(auth, provider)
}
export const resetPassword = (email: string) => sendPasswordResetEmail(auth, email)
export const leave = () => signOut(auth)

export async function resendVerification() {
  if (auth.currentUser) await sendEmailVerification(auth.currentUser)
}
/** Ask the server whether the email link was opened since signing in. */
export async function refresh(): Promise<Account | undefined> {
  await auth.currentUser?.reload()
  return auth.currentUser ? describe(auth.currentUser) : undefined
}

/** Check who is asking before removing anything. */
export async function confirm(password?: string) {
  const user = auth.currentUser
  if (!user) return
  if (password !== undefined)
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email!, password))
  else await reauthenticateWithPopup(user, new GoogleAuthProvider())
}
/** Delete everything stored online, then the sign-in itself. */
export async function deleteAccount() {
  const user = auth.currentUser
  if (!user) return
  const table = collection(db, 'users', user.uid, 'sessions')
  for (;;) {
    const page = await getDocs(query(table, limit(20)))
    if (page.empty) break
    await Promise.all(page.docs.map((row) => deleteDoc(row.ref)))
  }
  await deleteDoc(doc(db, 'users', user.uid))
  await deleteUser(user)
}

const PAGE = 20
// Two devices saving at once can finish out of order, so look back a little.
// Reading a change again has no effect.
const OVERLAP = 10
export function remote(uid: string): Remote {
  const table = collection(db, 'users', uid, 'sessions')
  const profile = doc(db, 'users', uid)
  return {
    async *changes(after) {
      let cursor: Cursor | undefined = after && [Math.max(0, after[0] - OVERLAP), 0]
      for (;;) {
        const page = await getDocs(
          query(
            table,
            orderBy('synced'),
            ...(cursor ? [where('synced', '>', new Timestamp(...cursor))] : []),
            limit(PAGE),
          ),
        )
        if (page.empty) return
        const rows = await Promise.all(
          page.docs.map(async (entry): Promise<Row> => {
            const { data, updated, deleted } = entry.data()
            if (deleted) return { id: entry.id, updated, deleted: true }
            const session = data instanceof Bytes ? await unpack(data.toUint8Array()) : undefined
            return { id: entry.id, updated, session: session?.id === entry.id ? session : undefined }
          }),
        )
        const last = page.docs[page.docs.length - 1].get('synced') as Timestamp
        cursor = [last.seconds, last.nanoseconds] satisfies Cursor
        yield { rows, cursor }
        if (page.size < PAGE) return
      }
    },
    async put(session, updated) {
      const data = Bytes.fromUint8Array(await pack({ ...session, updated }))
      await setDoc(doc(table, session.id), { data, updated, deleted: false, synced: serverTimestamp() })
    },
    async remove(id, updated) {
      await setDoc(doc(table, id), { updated, deleted: true, synced: serverTimestamp() })
    },
    async profile() {
      const row = await getDoc(profile)
      if (!row.exists()) return
      const { data, updated } = row.data()
      try {
        const value = JSON.parse(data)
        return {
          settings: value.settings && cleanSettings(value.settings),
          trial: cleanTrial(value.trial),
          updated,
        } satisfies Profile
      } catch {
        return
      }
    },
    async saveProfile({ updated, ...value }) {
      await setDoc(profile, { data: JSON.stringify(value), updated })
    },
  }
}
