import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { extname, join, normalize } from 'node:path'

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
}

/** Serve a built website from a subfolder, as GitHub Pages does. */
export async function serve(folder, base = '/Optisense/', port = 0) {
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    try {
      if (!pathname.startsWith(base)) throw new Error('Outside the site')
      const name = normalize(decodeURIComponent(pathname.slice(base.length))) || '.'
      const file = name === '.' || name === './' ? 'index.html' : name
      if (file.startsWith('..')) throw new Error('Outside the site')
      const body = await readFile(join(folder, file))
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' })
      res.end(body)
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return { url: `http://127.0.0.1:${server.address().port}${base}`, close: () => server.close() }
}
