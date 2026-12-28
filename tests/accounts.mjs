import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { initializeApp } from 'firebase/app'
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth } from 'firebase/auth'
import {
  Bytes,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  collection,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  setLogLevel,
  Timestamp,
} from 'firebase/firestore/lite'
import { serve } from './serve.mjs'

// Run inside Firebase's local emulators. Nothing here reaches a real account.
const AUTH = 'http://127.0.0.1:9099'
const DATA = 'http://127.0.0.1:8080/v1/projects/demo-optisense/databases/(default)/documents'
const password = randomBytes(12).toString('hex')
const step = (name) => console.log('  ' + name)

async function checkRules() {
  // Most writes here are meant to be refused.
  setLogLevel('silent')
  const client = (name) => {
    const app = initializeApp({ apiKey: 'test', projectId: 'demo-optisense' }, name)
    const auth = getAuth(app)
    connectAuthEmulator(auth, AUTH, { disableWarnings: true })
    const db = getFirestore(app)
    connectFirestoreEmulator(db, '127.0.0.1', 8080)
    return { auth, db }
  }
  const [one, two, guest] = ['one', 'two', 'guest'].map(client)
  const me = (await createUserWithEmailAndPassword(one.auth, 'rules-one@example.com', password)).user.uid
  await createUserWithEmailAndPassword(two.auth, 'rules-two@example.com', password)
  const id = '123-' + 'a'.repeat(64)
  const denied = (action) => assert.rejects(action, { code: 'permission-denied' })
  const at = (db, key = id) => doc(db, 'users', me, 'sessions', key)
  const row = (changes = {}) => ({
    data: Bytes.fromUint8Array(new Uint8Array(10)),
    updated: 1,
    deleted: false,
    synced: serverTimestamp(),
    ...changes,
  })
  await setDoc(at(one.db), row())
  await setDoc(doc(one.db, 'users', me), { data: '{}', updated: 1 })
  assert.ok((await getDoc(at(one.db))).exists())
  for (const { db } of [two, guest]) {
    await denied(getDoc(at(db)))
    await denied(getDocs(collection(db, 'users', me, 'sessions')))
    await denied(setDoc(at(db), row()))
    await denied(deleteDoc(at(db)))
    await denied(getDoc(doc(db, 'users', me)))
    await denied(setDoc(doc(db, 'users', me), { data: '{}', updated: 1 }))
    await denied(getDocs(collection(db, 'users')))
    await denied(setDoc(doc(db, 'elsewhere', 'x'), { a: 1 }))
  }
  // Owners can only store the expected shape.
  await denied(setDoc(at(one.db, 'other'), row()))
  await denied(setDoc(at(one.db), row({ synced: Timestamp.fromMillis(1) })))
  await denied(setDoc(at(one.db), row({ extra: 1 })))
  await denied(setDoc(at(one.db), row({ data: 'text' })))
  await denied(setDoc(at(one.db), row({ deleted: true })))
  await denied(setDoc(at(one.db), row({ data: Bytes.fromUint8Array(new Uint8Array(1_000_001)) })))
  await denied(setDoc(doc(one.db, 'users', me), { data: 'x'.repeat(20000), updated: 1 }))
  await setDoc(at(one.db), row({ data: Bytes.fromUint8Array(new Uint8Array(1_000_000)) }))
  await setDoc(at(one.db), { updated: 2, deleted: true, synced: serverTimestamp() })
  await deleteDoc(at(one.db))
  step('data rules keep every account private')
}

const site = await serve('dist-test')
let browser
let current
try {
  await checkRules()
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  const problems = []
  const google = []
  /** A separate browser profile, like another computer. */
  async function device() {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = (current = await context.newPage())
    page.setDefaultTimeout(30000)
    page.on('pageerror', (e) => problems.push(e.message))
    context.on('request', (req) => {
      const { hostname } = new URL(req.url())
      if (/google|gstatic|firebase/.test(hostname)) google.push(req.url())
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const dialog = page.getByRole('dialog')
    return {
      context,
      page,
      button,
      dialog,
      click: (name) => button(name).click(),
      text: (value) => page.getByText(value).first().waitFor(),
      open: () => page.goto(site.url),
      async account() {
        await page.locator('.accountButton').click()
        await dialog.waitFor()
      },
      async saved() {
        await page.waitForFunction(() => {
          const key = Object.keys(localStorage).find((name) => name.startsWith('sync:'))
          const { pending } = JSON.parse(localStorage.getItem(key) ?? '{}')
          return !Object.keys(pending ?? {}).length
        })
        await page.locator('.accountButton [aria-label=Saved]').waitFor()
      },
      async enter(email, secret) {
        await dialog.locator('[name=email]').fill(email)
        await dialog.locator('[name=password]').fill(secret)
        await dialog.locator('form .primary').click()
      },
      async screenshot(name) {
        if (!process.env.SCREENSHOTS) return
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({ path: join(process.env.SCREENSHOTS, name + '.png') })
      },
    }
  }
  const flick = (time) => ({
    time,
    outcome: 'accurate',
    direction: 'right',
    x: 0.002,
    y: 0,
    reactionMs: 200,
    flickMs: 180,
    smoothness: 80,
    tracking: 60,
    corrections: 1,
    jitter: 10,
    placement: 2,
  })
  const session = (n) => ({
    id: `${n}-${String(n).padStart(64, '0')}`,
    name: `Match ${n}.mp4`,
    date: Date.now() - (30 - n) * 60000,
    duration: 60,
    events: Array.from({ length: 24 }, (_, i) => flick(1 + i)),
    dpi: 800,
    sensitivity: 0.32,
    width: 1920,
    height: 1080,
    polling: 1000,
    color: 'red',
    mode: 'Deathmatch',
    quality: 'eco',
  })
  const load = (d, ...numbers) =>
    d.page.locator('[data-restore]').setInputFiles({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ app: 'optisense', version: 1, sessions: numbers.map(session) }),
      ),
    })
  const names = async (d) => {
    await d.click('History')
    return (await d.page.locator('td .link').allTextContents()).map((t) => t.trim()).sort()
  }
  const eventually = async (check) => {
    for (let i = 0; ; i++) {
      try {
        return await check()
      } catch (error) {
        if (i >= 60) throw error
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
    }
  }
  const codes = async () =>
    (await (await fetch(`${AUTH}/emulator/v1/projects/demo-optisense/oobCodes`)).json()).oobCodes
  const admin = (path) => fetch(`${DATA}/${path}`, { headers: { Authorization: 'Bearer owner' } })

  // A visitor who never signs in contacts nobody.
  const a = await device()
  await a.open()
  await a.button('Try a sample recording').waitFor()
  await load(a, 1, 2)
  await a.text('Backup restored: 2 added.')
  assert.deepEqual(google, [])
  step('guests never contact Google')

  // Create an account, then move existing recordings into it.
  await a.account()
  await a.screenshot('sign-in')
  await a.enter('player@example.com', 'wrong-password')
  await a.text('That email and password do not match an account.')
  await a.click('Create an account')
  await a.enter('player@example.com', 'short')
  assert.equal(await a.dialog.getByRole('heading', { name: 'Create account' }).count(), 1)
  await a.enter('player@example.com', password)
  await a.text('2 recordings were analyzed in this browser')
  await a.screenshot('account-new')
  await a.click('Add to my account')
  await a.text('Added 2 to your account.')
  await a.click('Close')
  await a.saved()
  await a.click('Dashboard')
  assert.deepEqual(await names(a), ['Match 1.mp4', 'Match 2.mp4'])
  assert.ok(
    (await codes()).some((c) => c.email === 'player@example.com' && c.requestType === 'VERIFY_EMAIL'),
  )
  step('sign up and move recordings')

  // Confirm the email address.
  const link = (await codes()).find((c) => c.requestType === 'VERIFY_EMAIL').oobLink
  await fetch(link)
  await a.account()
  await a.click('I confirmed it, or send a new link')
  await a.text('Your email is confirmed.')
  await a.click('Close')

  // The same account on a second computer, with changes in both directions.
  const b = await device()
  await b.open()
  await b.account()
  await b.enter('player@example.com', password)
  await b.text('Everything is saved to your account.')
  await b.click('Close')
  await b.click('Dashboard')
  await eventually(async () => assert.deepEqual(await names(b), ['Match 1.mp4', 'Match 2.mp4']))
  await b.click('Edit Match 1.mp4')
  await b.dialog.locator('[name=dpi]').fill('1600')
  await b.click('Save changes')
  await b.text('1600 DPI')
  await b.click('Settings')
  await b.dialog.locator('[name=dpi]').fill('1200')
  await b.click('Save settings')
  await b.saved()
  await b.click('History')
  await b.click('Delete Match 2.mp4')
  await b.text(/on every device/)
  await b.click('Delete analysis')
  await b.saved()
  await a.page.reload()
  await a.saved()
  await a.click('Dashboard')
  await eventually(async () => assert.deepEqual(await names(a), ['Match 1.mp4']))
  await a.text('1600 DPI')
  await a.click('Settings')
  assert.equal(await a.dialog.locator('[name=dpi]').inputValue(), '1200')
  await a.click('Close')
  step('two computers stay in step')

  // Offline changes wait on the device, survive a restart and arrive later.
  await a.context.setOffline(true)
  await load(a, 3)
  await a.text('Backup restored: 1 added.')
  await a.page.locator('.accountButton [aria-label=Offline]').waitFor()
  await a.page.reload()
  await a.click('Dashboard')
  await eventually(async () => assert.deepEqual(await names(a), ['Match 1.mp4', 'Match 3.mp4']))
  await a.account()
  await a.click('Sign out')
  await a.text(/1 change has not been saved/)
  await a.screenshot('sign-out-warning')
  await a.click('Stay signed in')
  await a.click('Close')
  await a.context.setOffline(false)
  await a.saved()
  await b.page.reload()
  await b.saved()
  await b.click('Dashboard')
  await eventually(async () => assert.deepEqual(await names(b), ['Match 1.mp4', 'Match 3.mp4']))
  step('offline changes')

  // Signing out clears this account from the device.
  await b.account()
  await b.click('Sign out')
  await b.button('Try a sample recording').waitFor()
  const left = await b.page.evaluate(async () => ({
    keys: Object.keys(localStorage),
    databases: (await indexedDB.databases()).map((d) => d.name),
  }))
  assert.ok(!left.keys.some((key) => /^(sync|profile):|signed-in/.test(key)), left.keys.join())
  assert.ok(!left.databases.some((name) => name.startsWith('optisense-')), left.databases.join())
  step('sign out')

  // Reset a forgotten password.
  await b.account()
  await b.click('Forgot password?')
  await b.dialog.locator('[name=email]').fill('player@example.com')
  await b.click('Send reset link')
  await b.text(/reset link is on its way/)
  assert.ok((await codes()).some((c) => c.requestType === 'PASSWORD_RESET'))
  step('password reset')

  // Google, through the emulator's stand-in for its window.
  const [popup] = await Promise.all([b.context.waitForEvent('page'), b.click('Continue with Google')])
  await popup.waitForLoadState()
  await popup.getByText('Add new account').click()
  await popup.locator('#email-input').fill('google-player@example.com')
  await popup.locator('#sign-in').click()
  await b.text('google-player@example.com')
  await b.text('Everything is saved to your account.')
  assert.equal(await b.page.getByText(/Confirm your email/).count(), 0)
  await b.click('Close')
  assert.equal(await b.page.locator('td .link').count(), 0, 'A new account must start empty')
  await load(b, 4)
  await b.saved()
  step('Google sign-in')

  // Closing the Google window is not an error.
  await b.account()
  await b.click('Sign out')
  await b.button('Try a sample recording').waitFor()
  await b.account()
  const [closed] = await Promise.all([b.context.waitForEvent('page'), b.click('Continue with Google')])
  await closed.waitForLoadState()
  await closed.close()
  await b.page.waitForFunction(() => !document.querySelector('.google').disabled)
  assert.equal(await b.dialog.getByRole('alert').count(), 0)
  await b.click('Close')

  // Delete an account with its data.
  const uid = await a.page.evaluate(() =>
    Object.keys(localStorage)
      .find((key) => key.startsWith('sync:'))
      .slice(5),
  )
  const stored = async () => (await (await admin(`users/${uid}/sessions`)).json()).documents?.length ?? 0
  assert.ok((await stored()) >= 2)
  await a.account()
  await a.click('Delete account')
  await a.dialog.locator('[name=password]').fill('not-the-password')
  await a.click('Delete everything')
  await a.text('That email and password do not match an account.')
  assert.ok((await stored()) >= 2, 'A wrong password must not delete anything')
  await a.dialog.locator('[name=password]').fill(password)
  await a.click('Delete everything')
  await a.button('Try a sample recording').waitFor()
  assert.equal(await stored(), 0)
  assert.equal((await admin(`users/${uid}`)).status, 404)
  await a.account()
  await a.enter('player@example.com', password)
  await a.text('That email and password do not match an account.')
  step('account deletion')

  // If an account cannot read its local database, it still must not display
  // the history that was open before sign-in.
  const visitor = await device()
  await visitor.open()
  await load(visitor, 5)
  await visitor.text('Backup restored: 1 added.')
  await visitor.account()
  await visitor.click('Create an account')
  await visitor.page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (...args) {
      if (this.name.startsWith('optisense-'))
        throw new DOMException('Database closed', 'InvalidStateError')
      return original.apply(this, args)
    }
  })
  await visitor.enter('newplayer@example.com', password)
  await visitor.text('newplayer@example.com')
  await visitor.click('Close')
  await visitor.button('Try a sample recording').waitFor()
  assert.equal(await visitor.button('Dashboard').count(), 0)
  assert.equal(await visitor.button('History').count(), 0)
  step('account isolation after storage failure')

  assert.deepEqual(problems, [])
  console.log('Account checks passed.')
} catch (error) {
  if (process.env.SCREENSHOTS)
    await current
      ?.screenshot({ path: join(process.env.SCREENSHOTS, 'failure-account.png') })
      .catch(() => {})
  throw error
} finally {
  await browser?.close()
  site.close()
}
