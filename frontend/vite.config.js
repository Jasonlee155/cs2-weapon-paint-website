import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { renderCatalog } from './catalog.mjs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function qrQueryRoute() {
  return {
    name: 'qr-query-route',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url?.startsWith('/?qr=')) {
          req.url = `/api/qr.php${req.url.slice(1)}`
        }
        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [qrQueryRoute(), react(), {
    name: 'localized-catalogs',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const type = req.url?.match(/^\/data\/([a-z_]+)_en\.json(?:\?|$)/)?.[1]
        if (!type) return next()
        try {
          const file = path.join(__dirname, 'public/data', `${type}_en.json`)
          const json = await renderCatalog(file, type)
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(json)
        } catch (error) {
          next(error)
        }
      })
    },
  }],
  server: {
    host: true,
    port: 5173,
    fs: {
      allow: [path.resolve(__dirname, '..')],
    },
    proxy: {
      '/images_qr': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
      '/qr-login': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
      '/api': 'http://127.0.0.1:8080',
      // LielXD 3D models/textures/HDRI - same-origin proxy (CORS-safe, streamed)
      '/lielxd': {
        target:
          'https://raw.githubusercontent.com/LielXD/CS2-WeaponPaints-Website/refs/heads/main/src',
        changeOrigin: true,
        secure: true,
        rewrite: (p) => p.replace(/^\/lielxd/, ''),
      },
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../dist'),
    emptyOutDir: true,
  },
})
