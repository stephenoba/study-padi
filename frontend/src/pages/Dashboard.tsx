import { Link } from 'react-router'

import type { CourseSummary } from '../api'
import { useCourses } from '../courses'
import { Icon, type IconName } from '../Icon'
import { countFiles } from '../notes'
import { PageHeading } from '../PageHeading'

export function Dashboard() {
  // Files may still be read while the student watches.
  const { data: courses, error, refetch } = useCourses({ follow: true })

  return (
    <>
      <PageHeading>Dashboard</PageHeading>
      {courses ? (
        <>
          {error && (
            <p className="alert" role="alert">
              These numbers may be out of date. {error.message}
            </p>
          )}
          {courses.length > 0 ? <Overview courses={courses} /> : <FirstCourse />}
        </>
      ) : error ? (
        <div className="problem">
          <p className="alert" role="alert">
            {error.message}
          </p>
          <button type="button" className="primary" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <p role="status">Loading…</p>
      )}
    </>
  )
}

function FirstCourse() {
  return (
    <div className="empty">
      <h2>Add your first course</h2>
      <p>All you need is its code and name.</p>
      <Link to="/courses/new" className="primary">
        <Icon name="add" />
        Add a course
      </Link>
    </div>
  )
}

function Overview({ courses }: { courses: CourseSummary[] }) {
  const total = (key: 'files_ready' | 'files_processing' | 'files_failed') =>
    courses.reduce((sum, course) => sum + course[key], 0)

  return (
    <>
      <dl className="stats">
        <Stat icon="course" label="Courses" value={courses.length} />
        <Stat icon="ready" label="Files ready" value={total('files_ready')} />
        <Stat icon="reading" label="Files being read" value={total('files_processing')} />
        <Stat icon="failed" label="Files failed" value={total('files_failed')} />
      </dl>
      <section className="your-courses">
        <div className="section-head">
          <h2>Your courses</h2>
          <Link to="/courses/new" className="primary">
            <Icon name="add" />
            Add a course
          </Link>
        </div>
        <ul className="courses">
          {courses.map((course) => (
            <li key={course.id}>
              <CourseCard course={course} />
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

function Stat({ icon, label, value }: { icon: IconName; label: string; value: number }) {
  return (
    <div>
      <dt>
        <Icon name={icon} />
        {label}
      </dt>
      <dd>{value}</dd>
    </div>
  )
}

function CourseCard({ course }: { course: CourseSummary }) {
  const { files_ready: ready, files_processing: reading, files_failed: failed } = course

  return (
    <article>
      <h3>
        <Link to={`/courses/${course.id}`}>{course.code}</Link>
      </h3>
      <p>{course.name}</p>
      <footer>
        {ready > 0 && (
          <span>
            <Icon name="ready" />
            {countFiles(ready)} ready
          </span>
        )}
        {reading > 0 && (
          <span>
            <Icon name="reading" />
            Reading {countFiles(reading)}
          </span>
        )}
        {failed > 0 && (
          <span className="bad">
            <Icon name="failed" />
            {countFiles(failed)} couldn&apos;t be read
          </span>
        )}
        {ready + reading + failed === 0 && (
          <span>
            <Icon name="empty" />
            No notes yet
          </span>
        )}
      </footer>
    </article>
  )
}
