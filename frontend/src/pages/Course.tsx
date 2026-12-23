import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type ChangeEvent, type DragEvent, type FormEvent, useId, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError, type Note } from '../api'
import { countFiles, removeNote, useCourse, useNotes, useSearch } from '../notes'
import { PageHeading } from '../PageHeading'
import { useUploads } from '../uploads'

export function Course() {
  const { id = '' } = useParams()
  // The key gives each course its own state, such as the search being typed.
  return /^\d+$/.test(id) ? <CoursePage key={id} id={id} /> : <NoCourse />
}

function CoursePage({ id }: { id: string }) {
  const { data: course, error, refetch } = useCourse(id)

  if (error instanceof ApiError && error.status === 404) return <NoCourse />
  return (
    <>
      <PageHeading>{course?.code ?? 'Course'}</PageHeading>
      {course ? (
        <>
          <p className="subtitle">{course.name}</p>
          <Notes courseId={course.id} />
        </>
      ) : error ? (
        <Problem error={error} retry={() => void refetch()} />
      ) : (
        <p role="status">Loading…</p>
      )}
      <Link to="/">All courses</Link>
    </>
  )
}

/** Unlike an unknown address, this keeps the menu, so the student can go straight on. */
function NoCourse() {
  return (
    <>
      <PageHeading>Page not found</PageHeading>
      <p>The address may be mistyped, or the course is gone.</p>
      <Link to="/">Go to your courses</Link>
    </>
  )
}

function Problem({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div className="problem">
      <p className="alert" role="alert">
        {error.message}
      </p>
      <button type="button" className="primary" onClick={retry}>
        Try again
      </button>
    </div>
  )
}

function Notes({ courseId }: { courseId: number }) {
  const client = useQueryClient()
  const { data: notes, error, refetch } = useNotes(courseId)
  const heading = useRef<HTMLHeadingElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const remove = useMutation({
    mutationFn: (note: Note) => removeNote(client, courseId, note.id),
    onSuccess: () => {
      // The button that had focus is gone, unless the student has moved on already.
      if (document.activeElement === document.body || document.activeElement === button.current) {
        heading.current?.focus()
      }
    },
  })
  const ready = notes?.filter((note) => note.status === 'ready').length ?? 0

  return (
    <>
      {ready > 0 && <Search courseId={courseId} />}
      <section className="section">
        <h2 ref={heading} tabIndex={-1}>
          Notes
        </h2>
        <Upload courseId={courseId} />
        {remove.error && (
          <p className="alert" role="alert">
            {remove.error.message}
          </p>
        )}
        <p role="status" className="note">
          {notes && summary(notes, ready)}
        </p>
        {notes && error && (
          <p className="alert" role="alert">
            This list may be out of date. {error.message}
          </p>
        )}
        {notes ? (
          <ul className="files">
            {notes.map((note) => (
              <li key={note.id}>
                <div>
                  <p>{note.name}</p>
                  <p className={note.status === 'failed' ? 'note bad' : 'note'}>
                    {note.status === 'failed'
                      ? note.error
                      : note.status === 'ready'
                        ? 'Ready'
                        : `Reading… ${note.progress}%`}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Delete ${note.name}`}
                  aria-disabled={remove.isPending}
                  onClick={(event) => {
                    if (!remove.isPending && window.confirm(`Delete ${note.name}?`)) {
                      button.current = event.currentTarget
                      remove.mutate(note)
                    }
                  }}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        ) : (
          error && <Problem error={error} retry={() => void refetch()} />
        )}
      </section>
    </>
  )
}

function summary(notes: Note[], ready: number): string {
  if (notes.length === 0) return 'Nothing here yet. Add notes to search them.'
  const reading = notes.filter((note) => note.status === 'processing').length
  const failed = notes.length - ready - reading
  return [
    reading > 0 && `Reading ${countFiles(reading)}. This can take a few minutes.`,
    ready > 0 && `${countFiles(ready)} ready to search.`,
    failed > 0 && `${countFiles(failed)} couldn't be read.`,
  ]
    .filter(Boolean)
    .join(' ')
}

function Upload({ courseId }: { courseId: number }) {
  const id = useId()
  const { upload, progress, problems } = useUploads(courseId)

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.currentTarget.files ?? [])]
    event.currentTarget.value = '' // so the same file can be chosen again
    if (files.length > 0) upload(files)
  }

  function drop(event: DragEvent) {
    event.preventDefault() // or the browser would open the file
    const files = [...event.dataTransfer.files]
    if (files.length > 0) upload(files)
  }

  return (
    <div className="upload" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
      <label htmlFor={id}>Add notes</label>
      <input
        id={id}
        type="file"
        multiple
        accept=".pdf,.docx,.pptx"
        aria-describedby={`${id}-hint`}
        onChange={choose}
      />
      <p id={`${id}-hint`} className="note">
        PDF, DOCX or PPTX, up to 50 MB each. You can also drop files here.
      </p>
      <p role="status">{progress}</p>
      {problems.length > 0 && (
        <div className="alert" role="alert">
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function Search({ courseId }: { courseId: number }) {
  const id = useId()
  const [question, setQuestion] = useState('')
  const { data: passages, error, isFetching, refetch } = useSearch(courseId, question)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const typed = (new FormData(event.currentTarget).get('q') as string).trim()
    if (typed && typed === question) void refetch()
    else setQuestion(typed)
  }

  return (
    <section className="section">
      <h2>Search your notes</h2>
      <form className="search" role="search" onSubmit={submit}>
        <div className="field">
          <label htmlFor={id}>What are you looking for?</label>
          <div className="control">
            <input id={id} name="q" type="search" required maxLength={500} autoComplete="off" />
          </div>
        </div>
        <button type="submit" className="primary">
          Search
        </button>
      </form>
      <p role="status" className="note">
        {isFetching
          ? 'Searching…'
          : passages &&
            (passages.length > 0
              ? 'The closest passages in your notes, best first:'
              : 'Nothing found.')}
      </p>
      {error && !isFetching && (
        <p className="alert" role="alert">
          {error.message}
        </p>
      )}
      {passages && passages.length > 0 && (
        <ol className="passages">
          {passages.map((passage, index) => (
            <li key={index}>
              <h3>
                {passage.note_name} · {passage.location}
              </h3>
              <p>{passage.text}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
