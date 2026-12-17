// Structured data for search engines. Server component. Every "<" is written as \u003c so a
// string in the data can never close the script tag (see the Next.js JSON-LD guide).
export function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  )
}
