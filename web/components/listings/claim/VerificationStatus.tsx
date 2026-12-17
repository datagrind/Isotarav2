// A status pill and one sentence for the state of an owner claim. Server component.
import { ShieldCheck } from 'lucide-react'
import type { ClaimStatus } from '@/lib/listings/types'

const COPY: Record<ClaimStatus, { label: string; tone: string; text: string }> = {
  pending: {
    label: 'Pending',
    tone: 'amber',
    text: 'Verification by mailed postcard is planned. Your details are saved and stay private until your claim is verified.',
  },
  verified: {
    label: 'Verified owner',
    tone: 'green',
    text: "Your details are shown on this home's public page.",
  },
  rejected: {
    label: 'Not verified',
    tone: 'red',
    text: 'We could not verify this claim. Your details stay private.',
  },
  revoked: {
    label: 'Claim withdrawn',
    tone: 'red',
    text: 'This claim is no longer active. Your details stay private.',
  },
}

export function statusLabel(status: ClaimStatus): string {
  return COPY[status].label
}

export function StatusPill({ status }: { status: ClaimStatus }) {
  const copy = COPY[status]
  return <span className={'pill ' + copy.tone}>{copy.label}</span>
}

export function VerificationStatus({ status }: { status: ClaimStatus }) {
  const copy = COPY[status]
  return (
    <div className="ls-status" role="status">
      <ShieldCheck size={20} aria-hidden="true" />
      <p>
        <StatusPill status={status} /> <span>{copy.text}</span>
      </p>
    </div>
  )
}
