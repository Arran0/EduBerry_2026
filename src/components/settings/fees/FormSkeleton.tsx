/**
 * A fee settings form while it loads: its groups at the real size (a title,
 * the card of rows, the note under it) and the save row, so the form grows
 * from it with no jump (design language, "grow from the skeleton").
 *
 * `groups` is the number of rows in each group, in order.
 */
export default function FormSkeleton({ groups, save = true, tall = false }: {
  groups: number[]
  save?: boolean
  /** Rows that hold more than one line of controls (a session's dates and progress). */
  tall?: boolean
}) {
  return (
    <div className="space-y-3" aria-busy="true">
      {groups.map((rows, g) => (
        <section key={g}>
          <div className="px-0.5 pb-1.5"><div className="skeleton h-3.5 w-36 rounded" /></div>
          <div className="fx-card divide-y divide-[#EEEAE1]">
            {Array.from({ length: rows }, (_, i) => tall ? (
              <div key={i} className="px-3.5 py-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="skeleton h-4 w-20 rounded" />
                  <div className="skeleton h-9 w-28 rounded-full" />
                </div>
                <div className="skeleton h-10 w-[340px] max-w-full rounded-xl" />
                <div className="skeleton h-1.5 w-full rounded-full" />
              </div>
            ) : (
              <div key={i} className="px-3.5 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1 basis-[160px] space-y-1.5">
                  <div className="skeleton h-3.5 w-40 rounded" />
                  <div className="skeleton h-3 w-56 max-w-full rounded" />
                </div>
                <div className="skeleton h-9 w-28 rounded-xl" />
              </div>
            ))}
          </div>
          <div className="px-0.5 pt-1.5"><div className="skeleton h-3 w-3/4 rounded" /></div>
        </section>
      ))}
      {save && (
        <div className="flex items-center gap-3">
          <div className="skeleton h-9 w-24 rounded-full" />
          <div className="skeleton h-3 w-52 rounded" />
        </div>
      )}
    </div>
  )
}
