import { Link } from 'react-router'

import { AppPage } from '../AppPage'
import { useCourses } from '../courses'

export function Courses() {
  const { data: courses, error, refetch } = useCourses()

  return (
    <AppPage title="Your courses">
      {courses ? (
        <>
          {courses.length > 0 ? (
            <>
              <ul className="courses">
                {courses.map(({ id, code, name }) => (
                  <li key={id}>
                    <h2>
                      <Link to={`/courses/${id}`}>{code}</Link>
                    </h2>
                    <p>{name}</p>
                  </li>
                ))}
              </ul>
              <Link to="/courses/new" className="primary">
                Add a course
              </Link>
            </>
          ) : (
            <div className="empty">
              <h2>Add your first course</h2>
              <p>All you need is its code and name.</p>
              <Link to="/courses/new" className="primary">
                Add a course
              </Link>
            </div>
          )}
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
    </AppPage>
  )
}
