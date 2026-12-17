// S0 placeholder. Task F1 replaces this file with the real root layout.
import type { ReactNode } from 'react'

export const metadata = { title: 'Isotara' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
