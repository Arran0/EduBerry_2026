/** How many recent homerooms the dashboard will show for this person: read
 *  from the same list it reads, so the skeleton has the real number of cards. */
export function recentHomeroomCount(staffId: string): number {
  if (typeof window === 'undefined') return 0
  try {
    const list = JSON.parse(localStorage.getItem(`hr_recent_${staffId}`) ?? '[]')
    return Array.isArray(list) ? Math.min(3, list.length) : 0
  } catch {
    return 0
  }
}

/** The recent-homerooms pane while its code loads: the same pane, header and
 *  cards at the real sizes, so the real one grows from it with no jump. */
export default function RecentHomeroomsSkeleton({ count }: { count: number }) {
  return (
    <div className="lg-pane p-2 sm:p-2.5" aria-busy="true">
      <div className="relative space-y-2">
        <div className="flex items-center justify-between gap-2 px-1.5 pt-1">
          <div className="flex items-center gap-2.5">
            <div className="skeleton w-9 h-9 rounded-xl" />
            <div className="space-y-1.5">
              <div className="skeleton h-3.5 w-32 rounded" />
              <div className="hidden sm:block skeleton h-2.5 w-40 rounded" />
            </div>
          </div>
          <div className="skeleton h-[30px] w-[74px] sm:w-[124px] rounded-full" />
        </div>
        {count === 0 ? (
          <div className="lg-content py-8 flex flex-col items-center gap-2.5">
            <div className="skeleton w-11 h-11 rounded-2xl" />
            <div className="skeleton h-3.5 w-36 rounded" />
            <div className="skeleton h-3 w-52 rounded" />
            <div className="skeleton h-[30px] w-32 rounded-full mt-1" />
          </div>
        ) : (
          <div className="space-y-2">
            {Array.from({ length: count }, (_, i) => (
              <div key={i} className="lg-content !border !border-slate-900/[0.09] flex items-center gap-3 px-3 sm:px-3.5 py-2.5">
                <div className="skeleton w-10 h-10 rounded-[12px] flex-shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-3.5 w-28 rounded" />
                  <div className="skeleton h-3 w-40 rounded" />
                </div>
                <div className="skeleton h-7 w-20 rounded-full flex-shrink-0" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
