import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import type { Action, Data } from '../src/model.ts'
import { mutate, project } from './domain.ts'
import { createSigner } from './passport.ts'
import { seed } from './seed.ts'

const day = 86400
const token = () => randomBytes(32).toString('hex')
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const derive = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    )
  })

class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function readBody(req: IncomingMessage) {
  const origin = req.headers.origin
  if (
    (origin && origin !== 'https://' + req.headers.host && origin !== 'http://' + req.headers.host) ||
    req.headers['sec-fetch-site'] === 'cross-site'
  ) {
    throw new ApiError(403, 'Cross-site requests are blocked.')
  }
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json')
    throw new ApiError(415, 'Expected a JSON request.')
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 65536) throw new ApiError(413, 'Request is too large.')
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString())
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    /* Report a single validation error below. */
  }
  throw new ApiError(400, 'Expected a JSON object.')
}

type Identity = { workspace: string; email: string; name: string; unit: string }
type Result = { data: Data | null; invite?: string }

export function createApi(dbPath: string) {
  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS accounts (
      email TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL,
      workspace TEXT REFERENCES workspaces(id), unit TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, workspace TEXT REFERENCES workspaces(id), email TEXT,
      name TEXT, unit TEXT, expires INTEGER
    );
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY, workspace TEXT REFERENCES workspaces(id), unit TEXT,
      expires INTEGER, UNIQUE(workspace, unit)
    );
  `)
  const signer = createSigner(db)
  function load(id: string): Data {
    const row = db.prepare('SELECT data FROM workspaces WHERE id=?').get(id)
    if (!row) throw new ApiError(401, 'Please sign in again.')
    return JSON.parse(String(row.data))
  }
  function save(id: string, data: Data) {
    db.prepare('INSERT INTO workspaces VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(
      id,
      JSON.stringify(data),
    )
  }

  const limits = new Map<string, { count: number; until: number }>()
  function limit(key: string, max: number) {
    const now = Date.now()
    for (const [k, item] of limits) if (item.until <= now) limits.delete(k)
    const item = limits.get(key) ?? { count: 0, until: now + 60000 }
    limits.set(key, item)
    if (++item.count > max) throw new ApiError(429, 'Too many requests. Try again in a minute.')
  }

  async function api(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const route = req.url?.split('?')[0]
    const cookie = (name: string) =>
      req.headers.cookie
        ?.split(/;\s*/)
        .find((c) => c.startsWith(name + '='))
        ?.slice(name.length + 1) ?? ''
    const session = digest(cookie('iso_session'))
    const cookies: string[] = []
    function setCookie(name: string, value: string, seconds: number) {
      const tls =
        ('encrypted' in req.socket && req.socket.encrypted) ||
        req.headers['x-forwarded-proto'] === 'https' ||
        req.headers.origin?.startsWith('https://')
      cookies.push(
        `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${tls ? '; Secure' : ''}`,
      )
    }
    function revoke() {
      db.prepare('DELETE FROM sessions WHERE id=?').run(session)
    }
    function view(identity: Identity, action?: Action): Result {
      const { workspace, email, name, unit } = identity
      const data = load(workspace)
      const user: Data['user'] = unit
        ? { role: 'tenant', name, email: email || 'tenant@example.com', demo: data.user.demo }
        : data.user
      let invite: string | undefined
      if (action?.type === 'invite') {
        if (unit || user.demo) throw new ApiError(403, 'Only registered owners can invite tenants.')
        const lease = data.units.find((u) => u.id === action.unitId)
        if (!lease?.tenant || lease.linked) throw new ApiError(400, 'Select an unlinked lease.')
        invite = token()
        db.prepare('INSERT OR REPLACE INTO invites VALUES (?,?,?,?)').run(
          digest(invite),
          workspace,
          lease.id,
          Date.now() + 7 * day * 1000,
        )
      } else if (action) {
        try {
          mutate(data, user, unit, action)
        } catch (error) {
          if (!(error instanceof Error) || error instanceof TypeError)
            throw new ApiError(400, 'Invalid request.')
          throw new ApiError(400, error.message)
        }
        save(workspace, data)
      }
      return { data: project(data, user, unit), invite }
    }
    function signIn(identity: Identity) {
      const { workspace, email, name, unit } = identity
      revoke()
      const key = token()
      const lifetime = 7 * day
      db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now())
      db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?)').run(
        digest(key),
        workspace,
        email,
        name,
        unit,
        Date.now() + lifetime * 1000,
      )
      setCookie('iso_session', key, lifetime)
      return view(identity)
    }

    try {
      if (req.method === 'GET' && route === '/api/passport-key') {
        res.end(JSON.stringify({ publicKey: signer.publicKey() }))
        return
      }
      if (
        !(req.method === 'GET' && route === '/api/state') &&
        !(
          req.method === 'POST' &&
          [
            '/api/register',
            '/api/login',
            '/api/logout',
            '/api/demo',
            '/api/action',
            '/api/passport',
          ].includes(route ?? '')
        )
      )
        throw new ApiError(404, 'Unknown endpoint.')
      const ip = req.socket.remoteAddress ?? ''
      limit(ip, 300)
      const body = req.method === 'POST' ? await readBody(req) : {}
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      let salt = '',
        hash = ''
      // Finish asynchronous work before starting the synchronous SQLite transaction.
      if (route === '/api/register' || route === '/api/login') {
        limit('auth:' + ip, 20)
        if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
          throw new ApiError(400, 'Enter a valid email address.')
        if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 128)
          throw new ApiError(400, 'Use a password with 8 to 128 characters.')
        if (route === '/api/register' && (!name || name.length > 100))
          throw new ApiError(400, 'Enter your name (up to 100 characters).')
        const existing =
          route === '/api/login' && db.prepare('SELECT salt FROM accounts WHERE email=?').get(email)
        salt = existing ? String(existing.salt) : token()
        hash = (await derive(body.password, salt)).toString('hex')
      }

      function handle(): Result | ReturnType<typeof signer.sign> {
        if (route === '/api/logout') {
          revoke()
          setCookie('iso_session', '', 0)
          return { data: null }
        }
        if (route === '/api/demo') {
          limit('demo:' + ip, 30)
          if (body.role !== 'owner' && body.role !== 'tenant') throw new ApiError(400, 'Choose a role.')
          let workspace = digest(cookie('iso_demo'))
          if (!db.prepare('SELECT id FROM workspaces WHERE id=?').get(workspace)) {
            const key = token()
            workspace = digest(key)
            save(workspace, seed())
            setCookie('iso_demo', key, 180 * day)
          }
          const demo = load(workspace)
          if (!demo.user.demo) throw new ApiError(403, 'Invalid demo.')
          const lease = body.role === 'tenant' ? demo.units[0] : undefined
          return signIn({ workspace, email: '', name: lease?.tenant ?? '', unit: lease?.id ?? '' })
        }
        if (route === '/api/login') {
          const account = db.prepare('SELECT * FROM accounts WHERE email=?').get(email) as
            | (Identity & { hash: string })
            | undefined
          if (!account || !timingSafeEqual(Buffer.from(account.hash, 'hex'), Buffer.from(hash, 'hex')))
            throw new ApiError(401, 'Incorrect email or password.')
          return signIn(account)
        }
        if (route === '/api/register') {
          if (db.prepare('SELECT email FROM accounts WHERE email=?').get(email))
            throw new ApiError(409, 'That email is already registered.')
          let workspace = token(),
            unit = ''
          if (body.invite !== undefined && body.invite !== '') {
            const code = digest(typeof body.invite === 'string' ? body.invite.trim() : '')
            const row = db
              .prepare('SELECT workspace,unit FROM invites WHERE code=? AND expires>?')
              .get(code, Date.now())
            const invalid = new ApiError(400, 'This invitation is invalid or expired.')
            if (!row) throw invalid
            workspace = String(row.workspace)
            unit = String(row.unit)
            const data = load(workspace)
            const lease = data.units.find((u) => u.id === unit)
            if (data.user.demo || !lease?.tenant || lease.linked) throw invalid
            lease.linked = true
            save(workspace, data)
            db.prepare('DELETE FROM invites WHERE code=?').run(code)
          } else {
            save(workspace, {
              user: { email, name, role: 'owner', demo: false },
              properties: [],
              units: [],
              payments: [],
              expenses: [],
              disputes: [],
              tickets: [],
              messages: [],
            })
          }
          db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(
            email,
            name,
            salt,
            hash,
            workspace,
            unit,
          )
          return signIn({ workspace, email, name, unit })
        }
        const identity = db
          .prepare('SELECT * FROM sessions WHERE id=? AND expires>?')
          .get(session, Date.now()) as Identity | undefined
        if (route === '/api/state') return identity ? view(identity) : { data: null }
        if (!identity) throw new ApiError(401, 'Please sign in again.')
        if (route === '/api/passport') {
          if (!identity.unit) throw new ApiError(403, 'Only tenants may export their passport.')
          const data = view(identity).data!
          try {
            return signer.sign(data, String(body.from), String(body.to))
          } catch {
            throw new ApiError(400, 'Select a valid range within your lease.')
          }
        }
        return view(identity, body as Action)
      }

      db.exec(req.method === 'GET' ? 'BEGIN' : 'BEGIN IMMEDIATE')
      let result: ReturnType<typeof handle>
      try {
        result = handle()
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      if (cookies.length) res.setHeader('Set-Cookie', cookies)
      res.end(JSON.stringify(result))
    } catch (error) {
      const known = error instanceof ApiError
      if (!known) console.error(error)
      res.statusCode = known ? error.status : 500
      res.end(JSON.stringify({ error: known ? error.message : 'Unable to process your request.' }))
    }
  }
  return Object.assign(api, { close: () => db.close() })
}
