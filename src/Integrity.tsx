import { useRef, useState } from 'react'
import { FileKey, ShieldCheck, ShieldQuestion, Upload } from 'lucide-react'
import { Modal } from './ui.tsx'
import type { Passport } from './passport.ts'

type Signed = { payload: Passport; signature: string }

export async function savePassport(from: string, to: string) {
  const response = await fetch('/api/passport', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to }),
  })
  const file = await response.json()
  if (!response.ok) throw new Error(file.error || 'Could not prepare a signed copy.')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }))
  a.download = 'Isotara-' + (file.payload.demo ? 'demo-' : '') + from + '-to-' + to + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
const decode = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0))

// Never use a key supplied by the file. Fetch only this installation's public key.
async function checkFile(file: File) {
  if (!crypto.subtle) throw Error('Open Isotara over HTTPS or localhost to check a signature.')
  if (file.size > 10 * 1024 * 1024) throw Error('Choose a signed copy under 10 MB.')
  const keyResponse = await fetch('/api/passport-key')
  if (!keyResponse.ok) throw Error('Could not load the workspace public key.')
  const { publicKey } = await keyResponse.json()
  const key = await crypto.subtle.importKey('spki', decode(publicKey), 'Ed25519', false, ['verify'])
  try {
    const { payload, signature }: Signed = JSON.parse(await file.text())
    const bytes = new TextEncoder().encode(JSON.stringify(payload))
    if (payload.version === 1 && (await crypto.subtle.verify('Ed25519', key, decode(signature), bytes)))
      return payload
  } catch {
    /* Malformed files cannot be authenticated. */
  }
  throw Error(
    'Signature does not match. This copy may have changed, come from a different installation, or use another file format.',
  )
}

export default function Integrity({ close }: { close: () => void }) {
  const [result, setResult] = useState<Passport>()
  const [warning, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  async function check(file: File) {
    setResult(undefined)
    warn('')
    setBusy(true)
    try {
      setResult(await checkFile(file))
    } catch (e) {
      warn((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Check a signed copy" onClose={close}>
      <div className="stack">
        <p className="muted">
          Choose a JSON copy from Rent passport. Your browser checks the signature locally. The file stays on
          your device.
        </p>
        <div className="integrity">
          <FileKey size={32} />
          <input
            ref={picker}
            hidden
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void check(file)
              e.target.value = ''
            }}
          />
          <button disabled={busy} className="btn primary" onClick={() => picker.current?.click()}>
            <Upload />
            {busy ? 'Checking…' : 'Choose signed copy'}
          </button>
        </div>
        {warning && (
          <div role="alert" className="error">
            <ShieldQuestion />
            {warning}
          </div>
        )}
        {result && (
          <section role="status" className="stack">
            <h3 className="actions">
              <ShieldCheck color="var(--green)" />
              Signature matches {result.demo && <span className="pill amber">Fictional demo</span>}
            </h3>
            <p>
              {result.tenant} · {result.property} · {result.unit}
              <br />
              {result.from} through {result.to}
            </p>
            <p>
              The records match the copy this installation signed on{' '}
              {new Date(result.issued).toLocaleString()}.
            </p>
          </section>
        )}
        <p className="muted">
          A signature checks the exported records only. It cannot establish someone’s identity, confirm a
          payment, or show later corrections.
        </p>
      </div>
    </Modal>
  )
}
