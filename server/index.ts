import { createServer } from 'node:http'
import { mkdirSync, readFile } from 'node:fs'
import { extname, join } from 'node:path'
import { createApi } from './api.ts'

const production = process.argv.includes('--production')
const dataDir = process.env.ISOTARA_DATA_DIR || '.data'
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
const api = createApi(join(dataDir, 'isotara.sqlite'))
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}
const server = createServer((req, res) => {
  const path = req.url?.split('?')[0] || '/'
  if (path.startsWith('/api/')) return void api(req, res)
  if (dev) return dev.middlewares(req, res)
  const file = path === '/' ? 'index.html' : path.slice(1)
  const type = mime[extname(file)]
  if (!type || !/^(assets\/)?[\w.-]+$/.test(file)) return res.writeHead(404).end()
  readFile(join('dist', file), (err, body) => {
    if (err) return res.writeHead(404).end()
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'",
    )
    res.writeHead(200, { 'Content-Type': type }).end(body)
  })
})
const dev = production
  ? null
  : await (
      await import('vite')
    ).createServer({
      configLoader: 'native',
      server: { middlewareMode: true, ws: { server } },
    })
const port = Number(process.env.PORT || 3000)
server.listen(port, process.env.HOST || '0.0.0.0', () => {
  const address = server.address()
  if (address && typeof address !== 'string') {
    console.log('Isotara listening on port', address.port)
    process.send?.(address.port)
  }
})
