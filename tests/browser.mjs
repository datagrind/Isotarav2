// Exercise the built app with a fresh temporary SQLite store, even when dev is running.
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const dir = await mkdtemp(join(tmpdir(), 'isotara-browser-'))
const server = fork('server/index.ts', ['--production'], {
  env: { ...process.env, PORT: '0', HOST: '127.0.0.1', ISOTARA_DATA_DIR: dir },
})
const exited = once(server, 'exit')
try {
  const [port] = await Promise.race([
    once(server, 'message', { signal: AbortSignal.timeout(15000) }),
    exited.then(() => {
      throw Error('Server exited before startup')
    }),
  ])
  for (const check of ['accounts', 'smoke', 'signature', 'layout', 'motion']) {
    execFileSync(process.execPath, ['tests/' + check + '.mjs'], {
      stdio: 'inherit',
      env: { ...process.env, BASE_URL: 'http://127.0.0.1:' + port },
    })
  }
} finally {
  server.kill()
  await exited
  await rm(dir, { recursive: true, force: true })
}
