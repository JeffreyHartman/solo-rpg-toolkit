/** The HTTP replies of the harness server: the files of the built web app, or a page that says to build it. */
import { createReadStream, realpathSync, statSync, type Stats } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { pipeline } from 'node:stream'

const NO_BUILD_PAGE = `<!doctype html><meta charset="utf-8"><title>Harness</title>
<p>The web app is not built. Run <code>npm install && npm run build</code> in
<code>web/</code>, or run <code>npm run dev</code> there and open the Vite URL.</p>`

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff': 'font/woff',
  '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.webp': 'image/webp', '.mp3': 'audio/mpeg',
}

const ABSOLUTE_TARGET = /^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i

/**
 * Answer `req` with a file of `webDist`, an absolute folder, or with the page that says to build the web app when
 * `webDist` is null.
 */
export function serveStatic(webDist: string | null, req: IncomingMessage, res: ServerResponse): void {
  const path = urlPath(req.url ?? '/')
  if (webDist === null) {
    if (path !== '/') notFound(res)
    else if (req.method !== 'GET') notAllowed(res, 'GET')
    else res.writeHead(200, { 'content-type': CONTENT_TYPES['.html']! }).end(NO_BUILD_PAGE)
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    notAllowed(res, 'GET, HEAD')
    return
  }
  const found = path === null ? null : staticFile(realpathSync(webDist), path)
  if (found === null) {
    notFound(res)
    return
  }
  const [file, stat] = found
  const headers = fileHeaders(stat)
  if (isNotModified(req, headers)) {
    res.writeHead(304, { etag: headers.etag }).end()
    return
  }
  res.writeHead(200, { 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream', ...headers })
  // The status line is sent, so a read error can only cut the connection.
  pipeline(createReadStream(file), res, (error) => {
    if (error) res.destroy()
  })
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'content-type': CONTENT_TYPES['.txt']! }).end('Not Found')
}

function notAllowed(res: ServerResponse, allow: string): void {
  res.writeHead(405, { allow, 'content-type': CONTENT_TYPES['.txt']! }).end('Method Not Allowed')
}

/** The decoded path of the request target `url`, which is a path or an absolute URL, or null for a bad percent escape. */
function urlPath(url: string): string | null {
  try {
    return decodeURIComponent(url.replace(ABSOLUTE_TARGET, '').split(/[?#]/, 1)[0] || '/')
  } catch {
    return null
  }
}

/**
 * The real path and the stat of the file of `root`, a real folder, that `path` names, with `index.html` for a folder.
 * Null for no file, and for a path whose real path leaves `root`, also through a symlink.
 */
function staticFile(root: string, path: string): [string, Stats] | null {
  const found = lookup(root, path)
  if (found === null) return null
  const [, stat] = found
  if (stat.isDirectory()) {
    const index = lookup(root, join(path, 'index.html'))
    return index !== null && index[1].isFile() ? index : null
  }
  return stat.isFile() ? found : null
}

function lookup(root: string, path: string): [string, Stats] | null {
  let real: string
  try {
    real = realpathSync(join(root, path))
  } catch {
    return null
  }
  const inside = relative(root, real)
  if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return null
  return [real, statSync(real)]
}

interface FileHeaders {
  'content-length': string
  'last-modified': string
  etag: string
}

function fileHeaders(stat: Stats): FileHeaders {
  return {
    'content-length': String(stat.size),
    'last-modified': stat.mtime.toUTCString(),
    etag: `"${stat.size}-${stat.mtimeMs}"`,
  }
}

/** Whether the browser has the file already: `If-None-Match` decides when the request has it, else `If-Modified-Since`. */
function isNotModified(req: IncomingMessage, headers: FileHeaders): boolean {
  const noneMatch = req.headers['if-none-match']
  if (noneMatch) {
    if (noneMatch.trim() === '*') return true
    return noneMatch.split(',').map((tag) => tag.trim().replace(/^W\//, '')).includes(headers.etag)
  }
  const since = Date.parse(req.headers['if-modified-since'] ?? '')
  return since >= Date.parse(headers['last-modified'])
}
