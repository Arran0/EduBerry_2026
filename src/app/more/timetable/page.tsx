'use client'

import React, { Suspense, lazy, useState } from 'react'
import { CalendarRange } from 'lucide-react'
import ProtectedLayout from '@/components/ProtectedLayout'
import PageBanner from '@/components/PageBanner'
import { useAuth } from '@/contexts/AuthContext'
import { isStaffRole } from '@/lib/supabase'
import { TIMETABLE_BANNER_DEFAULT } from '@/lib/pageConfig'
import { SmoothHeight } from '@/components/ui/Grow'
// Skeletons only (they import nothing but React), so the page shell does not
// pull the timetable kit in before the view it is waiting for.
import { TimetableWeekSkeleton, TimetableWorkspaceSkeleton } from '@/components/timetable/TimetableSkeletons'

// Lazy, so the page owns the placeholder: a skeleton of the real view that the
// loaded one grows from (design language, "grow").
const AdminTimetableBuilder = lazy(() => import('@/components/timetable/AdminTimetableBuilder'))
const StaffTimetableView    = lazy(() => import('@/components/timetable/StaffTimetableView'))
const StudentTimetableView  = lazy(() => import('@/components/timetable/StudentTimetableView'))

// The -mx/px pair widens the grow's clip to the phone edge the sheets bleed to
// (fx-bleed), so nothing is cut off while it moves.
const GROW_BLEED = '-mx-4 px-4 sm:mx-0 sm:px-0'

// Every view gets the wide canvas: the admin's master grid needs it, and a
// student or staff week reads better with its day columns given the room.
const MAX_W = 'max-w-7xl 2xl:max-w-[1720px]'

export default function TimetablePage() {
  const { user, profile } = useAuth()
  const isAdmin = profile?.role === 'admin'
  const isStaff = profile ? isStaffRole(profile.role) : false
  const [bannerEditing, setBannerEditing] = useState(false)

  return (
    <ProtectedLayout>
      <div data-page-theme="timetable" className="overflow-x-clip" style={{ minHeight: '100vh' }}>
        <PageBanner
          settingKey="timetable_banner"
          defaultBanner={TIMETABLE_BANNER_DEFAULT}
          icon={<CalendarRange size={26} className="text-white" />}
          backgroundIcon={<CalendarRange size={150} className="text-white" />}
          title="Timetable"
          isAdmin={isAdmin}
          maxWidth={MAX_W}
          onEditingChange={setBannerEditing}
          announcementRhythm
        />

        <div className={`${MAX_W} mx-auto px-4 sm:px-6 lg:px-8 pb-14`}>
          {/* Everything but the banner fades while the banner is being edited. */}
          <div
            aria-hidden={bannerEditing}
            style={{
              opacity: bannerEditing ? 0.35 : 1,
              pointerEvents: bannerEditing ? 'none' : 'auto',
              userSelect: bannerEditing ? 'none' : 'auto',
              transition: 'opacity 0.25s ease',
            }}
          >
            {!user ? null : isAdmin ? (
              // The view lives in the URL, which needs a Suspense boundary to
              // stay out of the static-render bailout.
              <SmoothHeight className={GROW_BLEED}>
                <Suspense fallback={<div className="pt-5 sm:pt-6"><TimetableWorkspaceSkeleton /></div>}>
                  <AdminTimetableBuilder />
                </Suspense>
              </SmoothHeight>
            ) : (
              <SmoothHeight className={GROW_BLEED}>
                <div className="pt-5 sm:pt-6">
                  <Suspense fallback={<TimetableWeekSkeleton />}>
                    {isStaff ? <StaffTimetableView staffId={user.id} /> : <StudentTimetableView studentId={user.id} />}
                  </Suspense>
                </div>
              </SmoothHeight>
            )}
          </div>
        </div>
      </div>
    </ProtectedLayout>
  )
}
