import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { AuthPanel } from '@/components/listings/claim/AuthPanel'
import { safeNext } from '@/lib/listings/urls'
import { getUser } from '@/lib/supabase/session'

export const metadata: Metadata = {
  title: 'Create your account',
  robots: { index: false, follow: false },
  alternates: { canonical: '/sign-up' },
}

type Props = { searchParams: Promise<{ next?: string | string[]; error?: string | string[] }> }

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

export default async function SignUpPage({ searchParams }: Props) {
  const params = await searchParams
  const rawNext = first(params.next)
  // Only same-site paths survive; anything else falls back to the account page.
  const next = rawNext ? safeNext(rawNext) : undefined
  if (await getUser()) redirect(next ?? safeNext(null))
  const notice =
    first(params.error) === 'confirm'
      ? 'That confirmation link did not work. It may have expired. Sign in, or create your account again.'
      : undefined
  return <AuthPanel mode="sign-up" next={next} notice={notice} />
}
