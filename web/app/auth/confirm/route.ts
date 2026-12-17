// Completes email confirmation. Supabase can send two link styles: `token_hash` + `type`
// (verifyOtp) and `code` (PKCE). Both end in a signed-in session and a redirect to `next`.
import type { EmailOtpType } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { safeNext } from '@/lib/listings/urls'

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const next = safeNext(params.get('next'))
  const tokenHash = params.get('token_hash')
  const type = params.get('type')
  const code = params.get('code')

  const supabase = await createServerSupabase()
  let failed = true
  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ type: type as EmailOtpType, token_hash: tokenHash })
    failed = Boolean(error)
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    failed = Boolean(error)
  }

  const target = failed ? `/sign-in?error=confirm&next=${encodeURIComponent(next)}` : next
  return NextResponse.redirect(new URL(target, request.url))
}
