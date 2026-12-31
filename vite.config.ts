import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// Modes
//   (default)  one self-contained page for the desktop app. It cannot use the network.
//   web        the website, with accounts once firebase.config.json is filled in.
//   test       the website against Firebase's local emulators.

interface Config {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
}

function accounts(mode: string): Config | null {
  if (mode === 'test')
    return { apiKey: 'test', authDomain: '127.0.0.1:9099', projectId: 'demo-optisense', appId: 'test' }
  if (mode !== 'web') return null
  const config: Config = JSON.parse(readFileSync('firebase.config.json', 'utf8'))
  const filled = Object.values(config).filter(Boolean).length
  if (!filled) return null
  if (filled < 4 || !/^[\w.-]+$/.test(config.authDomain))
    throw new Error(
      'firebase.config.json is incomplete. Fill in all four values or leave them all empty.',
    )
  return config
}

/** Allow only what each build needs. */
function policy(web: boolean, config: Config | null, emulator: boolean) {
  const hosts = emulator
    ? { script: 'http://127.0.0.1:9099 https://apis.google.com', frame: 'http://127.0.0.1:9099' }
    : { script: 'https://apis.google.com', frame: config ? 'https://' + config.authDomain : '' }
  const api = emulator
    ? 'http://127.0.0.1:9099 http://127.0.0.1:8080'
    : 'https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com'
  return {
    name: 'content-policy',
    apply: 'build',
    transformIndexHtml: (html) => {
      const rules = web
        ? [
            "default-src 'none'",
            `script-src 'self' blob:${config ? ' ' + hosts.script : ''}`,
            "worker-src 'self' blob:",
            "style-src 'self' 'unsafe-inline'",
            "font-src 'self' data:",
            "img-src 'self' data: blob:",
            'media-src blob:',
            "manifest-src 'self'",
            `connect-src 'self'${config ? ' ' + api : ''}`,
            config ? `frame-src ${hosts.frame}` : "frame-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
          ].join('; ')
        : undefined
      return rules
        ? html.replace(/content="default-src[^"]+"/, `content="${rules}"`)
        : html.replace(/connect-src [^"]+/, "connect-src 'none'")
    },
  } satisfies Plugin
}

/** Keep the website usable offline after the first visit. */
function offline(detector: string): Plugin {
  return {
    name: 'offline-site',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'link', attrs: { rel: 'manifest', href: './manifest.webmanifest' }, injectTo: 'head' },
      {
        tag: 'meta',
        attrs: {
          name: 'description',
          content:
            'Find your Valorant sensitivity from recorded matches. See where flicks land as you move and compare settings after you play. Videos stay on your device.',
        },
        injectTo: 'head',
      },
    ],
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const files = Object.keys(bundle).filter((name) => !name.endsWith('.html'))
        // A changed page needs a new release too, even if its files are the same.
        const page = bundle['index.html']
        const html = page?.type === 'asset' ? page.source : ''
        const version = createHash('sha256').update(files.join()).update(html).digest('hex').slice(0, 12)
        const source = readFileSync('web/sw.js', 'utf8')
          .replace('__VERSION__', version)
          .replace(' /* files */', files.map((name) => `, ${JSON.stringify('./' + name)}`).join(''))
        this.emitFile({ type: 'asset', fileName: 'sw.js', source })
        this.emitFile({ type: 'asset', fileName: 'detector.json', source: JSON.stringify({ detector }) })
      },
    },
  }
}

export default defineConfig(({ mode, command }) => {
  const web = mode === 'web' || mode === 'test'
  const config = accounts(mode)
  // A detector update includes trained weights and the pre/post-processing
  // rules. A styling-only release should never prompt a rescan.
  const identity = createHash('sha256')
  for (const name of [
    'headRank',
    'headSearch',
    'headWeights',
    'person',
    'personWeights',
    'vision',
    'feedback',
    'outlineMask',
    'outlineCalibration',
    'bodyEvidence',
    'context',
    'shotCues',
    'decode.worker',
  ])
    identity.update(readFileSync('src/' + name + '.ts'))
  const detector = identity.digest('hex').slice(0, 12)
  return {
    base: './',
    // The site can fetch the decoder on first use and cache it for offline work.
    // Only the self-contained desktop file needs its source inside the app script.
    resolve: {
      alias: web ? { './decode.worker?worker&inline': './decode.worker?worker' } : undefined,
    },
    publicDir: web ? 'web/public' : false,
    optimizeDeps: { include: ['mediabunny'] },
    define: {
      __DETECTOR__: JSON.stringify(detector),
      __WEB__: JSON.stringify(web),
      __EMULATOR__: JSON.stringify(mode === 'test'),
      __FIREBASE__: JSON.stringify(config),
    },
    plugins: [
      react(),
      ...(web ? [offline(detector)] : command === 'build' ? [viteSingleFile()] : []),
      policy(web, config, mode === 'test'),
    ],
    worker: { format: 'iife' },
    build: {
      target: 'es2022',
      reportCompressedSize: false,
      outDir: web ? (mode === 'test' ? 'dist-test' : 'dist-web') : 'dist',
    },
  }
})
