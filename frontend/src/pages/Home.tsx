import { useMutation, useQueryClient } from '@tanstack/react-query'

import { signOut } from '../api'
import { PageHeading } from '../PageHeading'
import { setUser, useSession } from '../session'

export function Home() {
  const client = useQueryClient()
  const { data: user } = useSession()
  const leave = useMutation({ mutationFn: signOut, onSuccess: () => setUser(client, null) })

  return (
    <>
      <header className="topbar">
        <span className="wordmark">study_padi</span>
        <span className="account">{user?.email}</span>
        <button
          type="button"
          onClick={() => !leave.isPending && leave.mutate()}
          aria-disabled={leave.isPending}
        >
          Sign out
        </button>
      </header>
      <main className="home">
        {leave.error && (
          <p className="alert" role="alert">
            {leave.error.message}
          </p>
        )}
        <PageHeading>Your courses</PageHeading>
        <div className="empty">
          <h2>Courses are coming next</h2>
          <p>
            You'll add your notes here and get a page to learn from, flash cards and test questions.
          </p>
        </div>
      </main>
    </>
  )
}
