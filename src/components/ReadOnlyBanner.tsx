'use client'

// Shown once the school has moved to EdZee and EduBerry is read-only
// (supabase-migrations/read_only_switch.sql). Everything can still be looked
// at; the database refuses changes, and the banner sends people to the new app.

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

const NEW_APP = 'https://muthamilpublicschool.edzee.org'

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
    <div role="status" className="sticky top-0 z-[100] w-full bg-amber-100 text-amber-950 text-sm border-b border-amber-200 px-4 py-2"
      style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
      <div className="mx-auto max-w-3xl flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-center">
        <span>
          <strong>Muthamil Public School has moved to EdZee.</strong>{' '}
          This app is read-only now. Sign in to the new app with the same email and password.
        </span>
        <a href={NEW_APP}
          className="inline-flex items-center rounded-full bg-amber-900 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-950">
          Open the new app
        </a>
      </div>
    </div>
  )
}
