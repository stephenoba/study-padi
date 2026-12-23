import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'

import { signOut } from './api'
import { useCourses } from './courses'
import { Drawer } from './Drawer'
import { Icon } from './Icon'
import { recheckUser, setUser, useSession } from './session'
import { useUploadWarning } from './uploads'
import { useMediaQuery } from './useMediaQuery'

/**
 * The frame around every signed-in page. It stays while pages change inside it. The menu is
 * beside the page if there's room, and otherwise behind a button in the navbar.
 */
export function AppShell() {
  const client = useQueryClient()
  const page = useLocation().key
  const isWide = useMediaQuery('(min-width: 60rem)')
  const [problem, setProblem] = useState<{ message: string; page: string }>()
  useUploadWarning()

  // The frame stays, so it wouldn't notice by itself that someone else signed in meanwhile.
  useEffect(() => recheckUser(client), [client, page])

  // The menu moved, and if it had the focus, that's gone.
  useEffect(() => {
    if (document.activeElement !== document.body) return
    document.querySelector('h1')?.focus({ preventScroll: true })
  }, [isWide])

  return (
    <div className={isWide ? 'shell wide' : 'shell'}>
      <header className="topbar">
        <div className="bar">
          {!isWide && (
            <Drawer>
              <SideMenu />
            </Drawer>
          )}
          <Link to="/" className="wordmark">
            study_padi
          </Link>
          <Account onProblem={(message) => setProblem(message ? { message, page } : undefined)} />
        </div>
        {/* About a click on this page, so it doesn't follow the student to the next one. */}
        {problem?.page === page && (
          <p className="alert" role="alert">
            {problem.message}
          </p>
        )}
      </header>
      {isWide && (
        <div className="sidebar">
          <SideMenu />
        </div>
      )}
      <main className="app">
        <Outlet />
      </main>
    </div>
  )
}

/**
 * Who is signed in, and the way out. Keep what follows the session in here: signing out would
 * otherwise draw the whole frame once more, and ask for the courses that were just cleared.
 */
function Account({ onProblem }: { onProblem: (message: string | null) => void }) {
  const client = useQueryClient()
  const { data: user } = useSession()
  const leave = useMutation({
    mutationFn: signOut,
    onMutate: () => onProblem(null),
    onSuccess: () => setUser(client, null),
    onError: ({ message }) => onProblem(message),
  })

  return (
    <>
      <span className="account">{user?.email}</span>
      <button
        type="button"
        className="secondary"
        onClick={() => !leave.isPending && leave.mutate()}
        aria-disabled={leave.isPending}
      >
        <Icon name="signOut" />
        <span className="label">Sign out</span>
      </button>
    </>
  )
}

function SideMenu() {
  const id = useId()
  const { data: courses, error } = useCourses()

  // NavLink marks the current page with aria-current, which the styles use too.
  return (
    <nav className="side-menu" aria-label="Main">
      <ul>
        <li>
          <NavLink to="/" end>
            <Icon name="dashboard" />
            Dashboard
          </NavLink>
        </li>
        <li>
          <NavLink to="/courses/new" end>
            <Icon name="add" />
            Add a course
          </NavLink>
        </li>
        <li>
          <NavLink to="/settings" end>
            <Icon name="settings" />
            Settings
          </NavLink>
        </li>
      </ul>
      {courses && courses.length > 0 && (
        <>
          <p id={id}>Your courses</p>
          <ul aria-labelledby={id}>
            {courses.map((course) => (
              <li key={course.id}>
                <NavLink to={`/courses/${course.id}`} end>
                  <Icon name="course" />
                  <span>{course.code}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </>
      )}
      {!courses && error && <p>Your courses can&apos;t be listed right now.</p>}
    </nav>
  )
}
