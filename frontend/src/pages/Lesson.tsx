import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import { useAgreement } from '../agreement'
import { ApiError, estimateRest, type Lesson as LessonData, type LessonPart } from '../api'
import { CostDialog } from '../CostDialog'
import { focusIfLost } from '../focus'
import { goOn, removeLesson, useLesson } from '../lessons'
import { modelName } from '../models'
import { useCourse } from '../notes'
import { PageHeading } from '../PageHeading'
import { Problem } from '../Problem'
import { NoCourse } from './Course'

export function Lesson() {
  const { id = '', lessonId = '' } = useParams()
  const isNumber = (value: string) => /^\d+$/.test(value)
  if (!isNumber(id) || !isNumber(lessonId)) return <NoCourse />
  return <LessonPage key={`${id}/${lessonId}`} courseId={Number(id)} lessonId={Number(lessonId)} />
}

function LessonPage({ courseId, lessonId }: { courseId: number; lessonId: number }) {
  const { data: course } = useCourse(String(courseId))
  const { data: lesson, error, errorUpdateCount, refetch } = useLesson(courseId, lessonId)

  if (error instanceof ApiError && error.status === 404) return <NoCourse />
  return (
    <>
      <PageHeading>{lesson?.topic ?? 'Lesson'}</PageHeading>
      {lesson ? (
        <>
          <Status lesson={lesson} courseId={courseId} />
          {error && (
            <p className="alert" role="alert">
              This lesson may be out of date. {error.message}
            </p>
          )}
          {lesson.parts.map((part, index) => (
            <Part key={index} part={part} />
          ))}
          <Remove lesson={lesson} courseId={courseId} />
        </>
      ) : errorUpdateCount > 0 ? (
        <Problem error={error} retry={() => void refetch()} />
      ) : (
        <p role="status">Loading…</p>
      )}
      <Link to={`/courses/${courseId}`}>{course ? `Back to ${course.code}` : 'Back to the course'}</Link>
    </>
  )
}

function Status({ lesson, courseId }: { lesson: LessonData; courseId: number }) {
  const client = useQueryClient()
  const message = useRef<HTMLParagraphElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const retry = useAgreement({
    estimate: () => estimateRest(courseId, lesson.id),
    start: (_: void, model) => goOn(client, courseId, lesson, model),
    onStarted: () => focusIfLost(message, button),
  })
  const { parts, status } = lesson
  // Told only to those who waited for it.
  const [waited, setWaited] = useState(false)
  if (status === 'writing' && !waited) setWaited(true)
  const written = parts.filter((part) => part.written).length
  const writers = new Set(parts.map((part) => part.model).filter(Boolean).map(modelName))

  return (
    <div className="lesson-status">
      <p role="status" ref={message} tabIndex={-1}>
        {status === 'writing' &&
          (parts.length === 0
            ? `${modelName(lesson.model)} is reading your notes and planning the lesson…`
            : `${modelName(lesson.model)} is writing part ${Math.min(written + 1, parts.length)} of ${parts.length}…`)}
        {status === 'ready' && waited && 'The lesson is ready.'}
        {status === 'not_covered' &&
          "Your notes don't seem to cover this. Add notes about it or choose another topic. If they do cover it, try again, perhaps with a stronger model."}
      </p>
      {writers.size > 0 && (
        <p className="note">
          Written by {[...writers].join(' and ')} from your notes. Examples may use made-up values. It can
          be wrong, so check what matters against the sources under each part.
        </p>
      )}
      {status === 'failed' && (
        <p className="alert" role="alert">
          {lesson.error}
        </p>
      )}
      {(status === 'failed' || status === 'not_covered') && (
        <>
          {retry.error && (
            <p className="alert" role="alert">
              {retry.error.message}
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="primary"
              ref={button}
              aria-disabled={retry.isPending}
              onClick={() => retry.begin()}
            >
              {retry.isPending ? 'One moment…' : 'Try again'}
            </button>
            <Link to="/settings">Settings</Link>
          </div>
          {retry.asked && (
            <CostDialog
              {...retry.asked}
              topic={lesson.topic}
              action="Finish this lesson"
              onAgree={retry.agree}
              onClose={retry.forget}
            />
          )}
        </>
      )}
    </div>
  )
}

function Part({ part }: { part: LessonPart }) {
  return (
    <section className="section part">
      <h2>
        {part.kind === 'example' && <span className="kind">Example</span>} {part.heading}
      </h2>
      {!part.written && <p className="note">Not written yet.</p>}
      {part.paragraphs.map((paragraph, index) => (
        <p key={index} className="written">
          {paragraph.text}
          {paragraph.sources.length > 0 && (
            <span className="cite">
              {' '}
              [<span className="visually-hidden">From </span>
              {paragraph.sources.join(', ')}]
            </span>
          )}
        </p>
      ))}
      {part.deleted_sources && (
        <p className="note">Some of this came from a file that has been deleted.</p>
      )}
      {part.sources.length > 0 && (
        <details>
          <summary>Where this comes from</summary>
          <ol className="passages">
            {part.sources.map((source) => (
              <li key={source.number}>
                <h3>
                  [{source.number}] {source.note_name} · {source.location}
                </h3>
                <p>{source.text}</p>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  )
}

function Remove({ lesson, courseId }: { lesson: LessonData; courseId: number }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const remove = useMutation({ mutationFn: () => removeLesson(client, courseId, lesson.id) })
  return (
    <>
      {remove.error && (
        <p className="alert" role="alert">
          {remove.error.message}
        </p>
      )}
      <div>
        <button
          type="button"
          className="secondary"
          aria-disabled={remove.isPending}
          onClick={() => {
            if (remove.isPending || !window.confirm('Delete this lesson?')) return
            // Given here, so it doesn't run if the student has left the page by then.
            remove.mutate(undefined, {
              onSuccess: () => void navigate(`/courses/${courseId}`, { replace: true }),
            })
          }}
        >
          Delete lesson
        </button>
      </div>
    </>
  )
}
