'use client'

// Shown while the school is moving to EdZee and EduBerry is read-only
// (supabase-migrations/read_only_switch.sql). Everything can still be looked
// at; the database refuses changes until the move is done.

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

export default function ReadOnlyBanner() {
  const [readOnly, setReadOnly] = useState(false)

  useEffect(() => {
    let live = true
    supabase.from('site_settings').select('value').eq('key', 'read_only').maybeSingle()
      .then(({ data }) => { if (live) setReadOnly(data?.value === true) })
    return () => { live = false }
  }, [])

  if (!readOnly) return null
  return (
    <div role="status" className="sticky top-0 z-[100] w-full bg-amber-100 text-amber-950 text-sm text-center px-4 py-2 border-b border-amber-200"
      style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
      The school is moving to EdZee. You can look at everything, but nothing can be changed until the move is finished.
    </div>
  )
}
