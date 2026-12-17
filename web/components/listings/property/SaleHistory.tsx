// Public sale history as a real table, newest first. The wrapper scrolls on its own if a
// narrow screen ever needs it, so the page never overflows.
import { formatDate, formatMoney } from '@/lib/listings/format'
import type { PropertySale } from '@/lib/listings/types'

export function SaleHistory({ sales }: { sales: PropertySale[] }) {
  return (
    <section className="ls-section" aria-labelledby="ls-sales">
      <h2 id="ls-sales">Sale history</h2>
      {sales.length === 0 ? (
        <div className="card ls-block">
          <p className="muted">No sales on record</p>
        </div>
      ) : (
        <div className="card ls-table-wrap" role="region" aria-labelledby="ls-sales-caption" tabIndex={0}>
          <table className="ls-table">
            <caption id="ls-sales-caption" className="ls-sr-only">
              Recorded sales of this home, newest first
            </caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Price</th>
                <th scope="col">Document type</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((sale) => (
                <tr key={sale.id}>
                  <th scope="row">
                    <time dateTime={sale.sale_date}>{formatDate(sale.sale_date)}</time>
                  </th>
                  <td>{sale.price_cents === null ? <span className="muted">Not disclosed</span> : formatMoney(sale.price_cents)}</td>
                  <td>{sale.doc_type ?? <span className="muted">Not on record</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
