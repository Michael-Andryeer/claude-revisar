import { createHash, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'

export const MAX_BODY_BYTES = 64 * 1024

export class HttpError extends Error {
  status: number

  constructor(status: number, code: string) {
    super(code)
    this.status = status
  }
}

const digest = (value: string) => createHash('sha256').update(value).digest()

export const isTokenValid = (header: string | string[] | undefined, token: string) =>
  typeof header === 'string' && timingSafeEqual(digest(header), digest(token))

export const isHostAllowed = (host: string | undefined, port: number) =>
  host === `127.0.0.1:${port}` || host === `localhost:${port}`

export const isOriginAllowed = (origin: string | undefined, port: number) =>
  origin === undefined || origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`

const parseBody = (text: string): unknown => {
  if (text.trim() === '') {
    return {}
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new HttpError(400, 'invalid-json')
  }
}

export const readJsonBody = (req: IncomingMessage): Promise<unknown> =>
  new Promise((done, fail) => {
    const declared = Number(req.headers['content-length'] ?? 0)
    if (declared > MAX_BODY_BYTES) {
      req.resume()
      fail(new HttpError(413, 'body-too-large'))
      return
    }
    const chunks: Buffer[] = []
    const progress = { size: 0, isRejected: false }
    req.on('data', (chunk: Buffer) => {
      if (progress.isRejected) {
        return
      }
      progress.size += chunk.length
      if (progress.size > MAX_BODY_BYTES) {
        progress.isRejected = true
        chunks.length = 0
        fail(new HttpError(413, 'body-too-large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (progress.isRejected) {
        return
      }
      try {
        done(parseBody(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        fail(error)
      }
    })
    req.on('error', fail)
  })

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}

export const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    ...BASE_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  res.end(payload)
}

export const sendError = (res: ServerResponse, status: number, code: string) => {
  if (status === 413) {
    res.setHeader('connection', 'close')
  }
  sendJson(res, status, { error: code })
}

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
].join('; ')

const STATIC_HEADERS = { ...BASE_HEADERS, 'content-security-policy': CONTENT_SECURITY_POLICY }

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
}

const NOT_BUILT_PAGE = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Revisões</title></head>
<body style="font-family: sans-serif; padding: 2rem">
<h1>Revisões</h1>
<p>A interface ainda não foi compilada. Rode <code>npm run build</code> na pasta <code>app/</code> e recarregue.</p>
</body>
</html>
`

export const resolveStaticPath = (distDir: string, pathname: string): string | null => {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (decoded.includes('\0')) {
    return null
  }
  const root = resolve(distDir)
  const relative = decoded.replace(/^\/+/, '') || 'index.html'
  const target = resolve(root, relative)

  return target.startsWith(root + sep) ? target : null
}

const sendText = (res: ServerResponse, status: number, contentType: string, body: string) => {
  res.writeHead(status, {
    ...STATIC_HEADERS,
    'content-type': contentType,
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

export const serveStatic = async (req: IncomingMessage, res: ServerResponse, distDir: string, pathname: string) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'text/plain; charset=utf-8', 'method not allowed')
    return
  }
  const target = resolveStaticPath(distDir, pathname)
  const info = target === null ? null : await stat(target).catch(() => null)
  if (target === null || info === null || !info.isFile()) {
    if (pathname === '/' || pathname === '/index.html') {
      sendText(res, 200, MIME_TYPES['.html'] ?? 'text/html', NOT_BUILT_PAGE)
      return
    }
    sendText(res, 404, 'text/plain; charset=utf-8', 'not found')
    return
  }
  res.writeHead(200, {
    ...STATIC_HEADERS,
    'content-type': MIME_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream',
    'content-length': info.size,
    'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(target)
    .on('error', () => res.destroy())
    .pipe(res)
}
