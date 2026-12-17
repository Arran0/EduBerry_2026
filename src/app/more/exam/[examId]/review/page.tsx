'use client'

import React, { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { useParams, useRouter } from 'next/navigation'
import ProtectedLayout from '@/components/ProtectedLayout'
import { useAuth } from '@/contexts/AuthContext'
import { ChevronLeft, CheckCircle2, XCircle, Lock, MessageSquare } from 'lucide-react'
import {
  ExamReview, ExamQuestion, ExamAnswer, AnswerResponse, fetchStudentReview,
} from '@/lib/exam'
import { EXAM_MAX_W } from '@/components/exam/ExamNav'
import { EXAM, Skeleton, QuestionImage } from '@/components/exam/examUi'
import { SmoothHeight } from '@/components/ui/Grow'

function renderResponse(q: ExamQuestion, resp: AnswerResponse): string {
  if (resp == null || resp === '') return '—'
  if (q.type === 'true_false') return resp === true ? 'True' : resp === false ? 'False' : '—'
  if (q.type === 'mcq') {
    const ids = Array.isArray(resp) ? resp : []
    const labels = (q.options ?? []).filter(o => ids.includes(o.id)).map(o => o.text)
    return labels.length ? labels.join(', ') : '—'
  }
  return typeof resp === 'string' ? resp : String(resp)
}

function correctText(q: ExamQuestion): string | null {
  if (q.type === 'true_false') return q.correct_answer === true ? 'True' : 'False'
  if (q.type === 'mcq') {
    const ids = Array.isArray(q.correct_answer) ? q.correct_answer : []
    return (q.options ?? []).filter(o => ids.includes(o.id)).map(o => o.text).join(', ')
  }
  if (q.type === 'integer') return q.correct_answer != null ? String(q.correct_answer) : null
  if (q.type === 'objective') return typeof q.correct_answer === 'string' ? q.correct_answer : null
  return null
}

export default function ExamReviewPage() {
  const { examId } = useParams<{ examId: string }>()
  const router = useRouter()
  const { user, profile } = useAuth()
  const [review, setReview] = useState<ExamReview | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user) return
    setLoading(true)
    fetchStudentReview(examId, user.id).then(r => { setReview(r); setLoading(false) })
  }, [examId, user])

  if (!user || !profile) return null

  // Results are visible once the teacher publishes, or straight away on an
  // immediate-results exam whose auto-grading has finalised this submission.
  const canReview = review?.canReview ?? false
  const answersByQ: Record<string, ExamAnswer> = {}
  for (const a of review?.answers ?? []) answersByQ[a.question_id] = a

  return (
    <ProtectedLayout>
      <div data-page-theme="exam">
        <div style={{ minHeight: '100vh' }}>
          <div className={`${EXAM_MAX_W} mx-auto px-4 sm:px-6 lg:px-8 py-6`}>
            <button onClick={() => router.push('/more/exam')} className={`${EXAM.ghostBtnSm} mb-4`}>
              <ChevronLeft size={16} /> Back to Exams
            </button>

            {/* Grows from its skeleton to the real review (design language, "grow"). */}
            <SmoothHeight>
            {loading ? (
              <ReviewSkeleton />
            ) : !review ? (
              <div className={`${EXAM.card} p-10 text-center text-[#71717A] animate-fade-in`}>Exam not found.</div>
            ) : !canReview ? (
              <div className={`${EXAM.card} p-10 text-center animate-fade-in`}>
                <Lock size={36} className="text-[#D4D4D8] mx-auto mb-3" />
                <p className="text-[#27272A] font-semibold">Results not published yet</p>
                <p className="text-sm text-[#A1A1AA] mt-1">Your teacher hasn&apos;t published the results for this exam.</p>
              </div>
            ) : (
              <div className="animate-fade-in">
                <div className="flex items-center justify-between gap-3 mb-5">
                  <div>
                    <h1 className="font-display text-xl font-bold text-[#18181B]">{review.exam.title}</h1>
                    {review.exam.subject && <p className="text-xs text-[#A1A1AA]">{review.exam.subject}</p>}
                  </div>
                  {review.submission?.is_absent ? (
                    <span className="border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-rose-600">Absent</span>
                  ) : review.submission?.total_score != null ? (
                    <div className="text-right">
                      <div className="text-lg font-bold text-[#18181B] tabular-nums">{review.submission.total_score}<span className="text-[#A1A1AA] text-sm">/{review.submission.max_score}</span></div>
                      <div className="text-[11px] text-[#A1A1AA]">your score</div>
                    </div>
                  ) : null}
                </div>

                <div className="space-y-3">
                  {review.questions.map((q, idx) => {
                    const ans = answersByQ[q.id]
                    const isObjective = q.type === 'mcq' || q.type === 'true_false' || q.type === 'integer'
                    return (
                      <motion.div
                        key={q.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.28, delay: Math.min(idx * 0.04, 0.3), ease: [0.22, 0.61, 0.36, 1] }}
                        className={`${EXAM.card} p-4`}
                      >
                        <div className="flex items-start justify-between gap-3 mb-2">
                          <p className="text-sm font-medium text-[#27272A]"><span className="text-[#A1A1AA] mr-2">Q{idx + 1}.</span>{q.prompt}</p>
                          <span className="shrink-0 text-sm font-semibold text-[#27272A] tabular-nums">{ans?.awarded_marks ?? 0}<span className="text-[#A1A1AA] font-normal">/{q.marks}</span></span>
                        </div>

                        {q.image_url && <QuestionImage src={q.image_url} alt={`Figure for question ${idx + 1}`} className="mb-2" />}

                        <div className="text-sm text-[#52525B] bg-[#F8F8F7] px-3 py-2 mb-2">
                          <span className="text-xs text-[#A1A1AA]">Your answer: </span>{renderResponse(q, ans?.response ?? null)}
                        </div>

                        {correctText(q) && (
                          <div className="flex items-center gap-1.5 text-sm mb-1">
                            {isObjective && (ans?.is_correct === true
                              ? <CheckCircle2 size={15} className="text-emerald-500" />
                              : <XCircle size={15} className="text-rose-400" />)}
                            <span className="text-xs text-[#A1A1AA]">{q.type === 'objective' ? 'Reference' : 'Correct'}: </span>
                            <span className="text-[#52525B]">{correctText(q)}</span>
                          </div>
                        )}

                        {ans?.remark && (
                          <div className="mt-2 flex items-start gap-2 text-sm bg-[#F4F2EC] border border-[#E7E2D8] px-3 py-2 text-[#9C7F2C]">
                            <MessageSquare size={14} className="mt-0.5 shrink-0" />
                            <span>{ans.remark}</span>
                          </div>
                        )}
                      </motion.div>
                    )
                  })}
                </div>
              </div>
            )}
            </SmoothHeight>
          </div>
        </div>
      </div>
    </ProtectedLayout>
  )
}

function ReviewSkeleton() {
  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-5">
        <div className="space-y-2">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-3 w-24" />
        </div>
        <Skeleton className="h-10 w-16" />
      </div>
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className={`${EXAM.card} p-4 space-y-2`}>
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        ))}
      </div>
    </div>
  )
}
