import { useState } from 'react'
import { type Location, Navigate, Outlet, useLocation } from 'react-router'

import type { User } from './api'
import { ServerProblem } from './pages/Problem'
import { useSession } from './session'

/** Where to go after signing in. Kept in the history entry of the signed-out pages. */
interface ReturnTo {
  from: Location
  /** Who was there, if it was left by signing out. It's only offered back to them. */
  userId?: number
}

function Loading() {
  return (
    <p className="loading" role="status">
      Loading…
    </p>
  )
}

/** Private pages. Visitors go to sign in, then come back to where they were headed. */
export function RequireUser() {
  const session = useSession()
  const from = useLocation()
  const [lastUser, setLastUser] = useState<User>()
  if (session.data && session.data.id !== lastUser?.id) setLastUser(session.data)

  // The key rebuilds the page if the user changes, so nothing on screen carries over.
  if (session.data) return <Outlet key={session.data.id} />
  if (session.data === null) {
    const state: ReturnTo = { from, userId: lastUser?.id }
    return <Navigate to="/login" replace state={state} />
  }
  if (session.isError) return <ServerProblem retry={() => void session.refetch()} />
  return <Loading />
}

/** Sign in and sign up. Once someone is signed in, this sends them on. */
export function RequireVisitor() {
  const session = useSession()
  const returnTo = useLocation().state as ReturnTo | null
  if (session.data) {
    const theirs = returnTo?.userId === undefined || returnTo.userId === session.data.id
    return <Navigate to={(theirs && returnTo?.from) || '/'} replace />
  }
  if (session.data === null) return <Outlet />
  if (session.isError) return <ServerProblem retry={() => void session.refetch()} />
  return <Loading />
}
