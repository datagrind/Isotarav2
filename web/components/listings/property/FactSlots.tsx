// The computed public-data slots. A slot with a value shows it with its source; an available slot
// without a value shows nothing; a planned slot shows what it will show (unless `valuesOnly`).
import type { FactSlot } from '@/lib/listings/facts'

export function FactSlots({ slots, valuesOnly = false }: { slots: FactSlot[]; valuesOnly?: boolean }) {
  const shown = slots.filter((slot) => (slot.status === 'available' ? slot.value !== null : !valuesOnly))
  if (shown.length === 0) return null
  return (
    <section className="ls-section" aria-labelledby="ls-slots">
      <h2 id="ls-slots">More about this home</h2>
      <ul className="ls-slots">
        {shown.map((slot) => {
          const value = slot.status === 'available' ? slot.value : null
          const items = value?.items && value.items.length > 0 ? value.items : null
          return (
            <li className={items ? 'card ls-block ls-slot-wide' : 'card ls-block'} key={slot.key}>
              <div className="ls-slot-head">
                <h3>{slot.label}</h3>
                {value ? null : <span className="pill amber">Planned</span>}
              </div>
              {value ? (
                <>
                  <p>{value.text}</p>
                  {items && (
                    <dl className="ls-facts">
                      {items.map((item) => (
                        <div key={item.label}>
                          <dt>{item.label}</dt>
                          <dd>{item.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {value.detail && <p className="muted">{value.detail}</p>}
                  <p className="muted">{value.source}</p>
                </>
              ) : (
                <p className="muted">{slot.summary}</p>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
