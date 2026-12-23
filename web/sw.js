// Each release caches its own complete set of files, so the website also works
// offline and never mixes versions. Online visits always get the newest page.
const VERSION = 'optisense-__VERSION__'
const FILES = ['./', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png' /* files */]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(FILES.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Other sites can share this origin. The release before this one stays
      // for pages that are still open on it.
      const ours = (await caches.keys()).filter((name) => name.startsWith('optisense-'))
      const older = ours.filter((name) => name !== VERSION)
      await Promise.all(older.slice(0, -1).map((name) => caches.delete(name)))
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return
  event.respondWith(request.mode === 'navigate' ? page(request) : file(request))
})

async function page(request) {
  try {
    return await fetch(request)
  } catch (error) {
    const saved = await (await caches.open(VERSION)).match('./')
    if (saved) return saved
    throw error
  }
}

// File names contain a hash of their content, so a cached copy is never outdated.
async function file(request) {
  for (const name of await caches.keys()) {
    if (!name.startsWith('optisense-')) continue
    const saved = await (await caches.open(name)).match(request)
    if (saved) return saved
  }
  return fetch(request)
}
