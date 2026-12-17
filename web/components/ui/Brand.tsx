// The brand mark and wordmark, lifted unchanged from src/main.tsx. With `href` it is a link.
import Link from 'next/link'

const mark = (
  <>
    <svg className="brand-mark" viewBox="0 0 44 44" fill="none" aria-hidden="true">
      <path d="M3 20 22 4l19 16v19H3z" fill="#e7f2c9" />
      <path d="M8 22 22 10l14 12v13H8z" fill="#194537" />
      <circle cx="23" cy="22" r="5" fill="#ffbf65" />
      <path d="M6 33q11-11 32 2v3H6zM17 35q10-11 21-10v11z" fill="#e7f2c9" stroke="#194537" strokeWidth="1.6" />
    </svg>
    Isotara
  </>
)

export function Brand({ href }: { href?: string }) {
  return href ? (
    <Link className="brand" href={href}>
      {mark}
    </Link>
  ) : (
    <div className="brand">{mark}</div>
  )
}
