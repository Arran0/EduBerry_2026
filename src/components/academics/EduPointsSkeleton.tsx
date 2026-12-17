/* EduPoints while they load (design language, "grow from the skeleton"): the
   cover-flow's three cards, the middle one forward. Its own module so the
   Academics page can show it while StudentGameSection's code is in flight, and
   the section shows the same one while its standings load. */
export default function EduPointsSkeleton() {
  return (
    <div className="relative h-[132px] flex items-center justify-center gap-2" aria-busy="true">
      <span className="sr-only">Loading your EduPoints…</span>
      {[0.75, 1, 0.75].map((s, i) => (
        <div
          key={i}
          className="rounded-2xl bg-white/55 border border-white/60 animate-pulse"
          style={{ width: 132 * s, height: 132 * s, opacity: i === 1 ? 1 : 0.55 }}
        />
      ))}
    </div>
  )
}
