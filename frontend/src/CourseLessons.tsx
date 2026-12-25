import { useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useId, useRef } from 'react'
import { Link, useNavigate } from 'react-router'

import { useAgreement } from './agreement'
import { useAISettings } from './ai'
import { estimateLesson, type LessonSummary } from './api'
import { CostDialog } from './CostDialog'
import { focusIfLost } from './focus'
import { startLesson, useLessons } from './lessons'
import { LocalModelStatus } from './LocalModelStatus'
import { modelName } from './models'
import { Problem } from './Problem'
import { currentUserId } from './session'

const STATES: Record<LessonSummary['status'], string> = {
  writing: 'Being written…',
  ready: 'Ready',
  not_covered: 'Not in your notes',
  failed: 'Not finished',
}

/** A course's lessons, and a way to ask for another once there are notes to write it from. */
export function CourseLessons({ courseId, canStart }: { courseId: number; canStart: boolean }) {
  const { data: lessons, error, errorUpdateCount, refetch } = useLessons(courseId)
  const isMissing = !lessons && errorUpdateCount > 0 // also while it's asked for again
  const heading = useRef<HTMLHeadingElement>(null)
  const problem = useRef<HTMLDivElement>(null)

  async function retry() {
    if ((await refetch()).isSuccess) focusIfLost(heading, problem)
  }

  if (!canStart && !isMissing && !lessons?.length) return null

  return (
    <section className="section">
      <h2 ref={heading} tabIndex={-1}>
        Lessons
      </h2>
      {canStart && <NewLesson courseId={courseId} />}
      {isMissing && (
        <div ref={problem}>
          <Problem error={error} retry={() => void retry()} />
        </div>
      )}
      {error && lessons && (
        <p className="alert" role="alert">
          This list may be out of date. {error.message}
        </p>
      )}
      {lessons && lessons.length > 0 && (
        <ul className="files">
          {lessons.map((lesson) => (
            <li key={lesson.id}>
              <div>
                <Link to={`/courses/${courseId}/lessons/${lesson.id}`}>{lesson.topic}</Link>
                <p className={lesson.status === 'failed' ? 'note bad' : 'note'}>
                  {STATES[lesson.status]}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function NewLesson({ courseId }: { courseId: number }) {
  const id = useId()
  const client = useQueryClient()
  const navigate = useNavigate()
  const { data: settings } = useAISettings()
  const lesson = useAgreement({
    estimate: async (topic: string) => estimateLesson(currentUserId(client), courseId, topic),
    start: (topic, model) => startLesson(client, courseId, topic, model),
    onStarted: ({ id }) => void navigate(`/courses/${courseId}/lessons/${id}`),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const topic = (new FormData(event.currentTarget).get('topic') as string).trim()
    if (topic) lesson.begin(topic)
  }

  return (
    <>
      <form className="search" onSubmit={submit}>
        <div className="field">
          <label htmlFor={id}>What do you want to learn?</label>
          <div className="control">
            <input
              id={id}
              name="topic"
              type="text"
              required
              maxLength={200}
              pattern=".*\S.*"
              title="Type a topic or a question."
              autoComplete="off"
              aria-describedby={`${id}-hint`}
            />
          </div>
        </div>
        <button type="submit" className="primary" aria-disabled={lesson.isPending}>
          {lesson.isPending ? 'One moment…' : 'Write a lesson'}
        </button>
      </form>
      <p id={`${id}-hint`} className="note">
        A topic from your notes, or a question about them.
        {settings && (
          <>
            {' '}
            {modelName(settings.provider === 'openai' ? settings.openai_model : settings.ollama_model)}{' '}
            writes it. {settings.provider === 'openai' && 'You see the cost before anything is sent to OpenAI. '}
            <Link to="/settings">Change the model</Link>
          </>
        )}
      </p>
      {lesson.error && (
        <p className="alert" role="alert">
          {lesson.error.message}
        </p>
      )}
      {lesson.asked && (
        <CostDialog
          {...lesson.asked}
          topic={lesson.asked.values}
          action="Write this lesson"
          onAgree={lesson.agree}
          onClose={lesson.forget}
        />
      )}
      {settings?.provider === 'ollama' && <LocalModelStatus model={settings.ollama_model} quiet />}
    </>
  )
}
