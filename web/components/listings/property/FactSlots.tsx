// The computed public-data slots. Phase 1: every slot is "Planned" and shows no value.
import type { FactSlot } from '@/lib/listings/facts'

export function FactSlots({ slots }: { slots: FactSlot[] }) {
  return (
    <section className="ls-section" aria-labelledby="ls-slots">
      <h2 id="ls-slots">More about this home</h2>
      <ul className="ls-slots">
        {slots.map((slot) => (
          <li className="card ls-block" key={slot.key}>
            <div className="ls-slot-head">
              <h3>{slot.label}</h3>
              {slot.value ? null : <span className="pill amber">Planned</span>}
            </div>
            {slot.value ? (
              <>
                <p>{slot.value.text}</p>
                {slot.value.detail && <p className="muted">{slot.value.detail}</p>}
                <p className="muted">{slot.value.source}</p>
              </>
            ) : (
              <p className="muted">{slot.summary}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
