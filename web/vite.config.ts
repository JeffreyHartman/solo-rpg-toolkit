import { cpSync, createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

const harness = process.env.HARNESS_URL ?? 'http://127.0.0.1:8765'

const DICE_ASSETS = fileURLToPath(new URL('../node_modules/@3d-dice/dice-box-threejs/public', import.meta.url))
const TYPES: Record<string, string> = { '.webp': 'image/webp', '.mp3': 'audio/mpeg' }

/** Serves the textures and sounds of the 3D dice under `/dice/` in dev, and copies them to `dist/dice/` on build. */
function diceAssets(): Plugin {
  let outDir = 'dist'
  return {
    name: 'dice-assets',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir)
    },
    configureServer(server) {
      server.middlewares.use('/dice', (req, res, next) => {
        const path = join(DICE_ASSETS, normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!)))
        if (!path.startsWith(DICE_ASSETS) || !existsSync(path) || !statSync(path).isFile()) return next()
        res.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream')
        createReadStream(path).pipe(res)
      })
    },
    closeBundle() {
      cpSync(DICE_ASSETS, join(outDir, 'dice'), { recursive: true })
    },
  }
}

export default defineConfig({
  plugins: [svelte(), diceAssets()],
  server: {
    host: '0.0.0.0',
    port: 5199,
    strictPort: true,
    proxy: { '/ws': { target: harness, ws: true } },
  },
})
