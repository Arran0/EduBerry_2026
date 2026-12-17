/**
 * The mail-style leave list (LeaveAppList, variant "row") in grey while a
 * folder loads: flush rows divided by hairlines, each with the face and the
 * three lines a real row has, at the real height. The list fades in where it
 * stood as the folder eases to its own height (design language, "grow").
 */
export default function LeaveAppListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="bg-white border-y border-slate-200 divide-y divide-slate-100" aria-busy="true" aria-label="Loading applications">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-2.5 px-3 sm:px-4 py-2.5">
          <div className="skeleton w-[34px] h-[34px] rounded-full flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="h-4 flex items-center gap-2">
              <div className="skeleton h-3 rounded" style={{ width: `${30 + ((i * 17) % 25)}%` }} />
              <div className="skeleton h-2.5 w-10 rounded ml-auto" />
            </div>
            <div className="h-4 mt-[3px] flex items-center gap-1.5">
              <div className="skeleton h-3.5 w-7 rounded" />
              <div className="skeleton h-3 w-24 rounded" />
              <div className="skeleton h-3.5 w-14 rounded-full ml-auto" />
            </div>
            <div className="h-4 mt-[3px] flex items-center">
              <div className="skeleton h-2.5 w-3/5 rounded" />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
