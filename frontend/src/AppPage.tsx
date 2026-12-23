import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { signOut } from './api'
import { PageHeading } from './PageHeading'
import { setUser, useSession } from './session'
import { useUploadWarning } from './uploads'

/** The frame around every signed-in page. */
export function AppPage({ title, children }: { title: string; children: ReactNode }) {
  const client = useQueryClient()
  const { data: user } = useSession()
  useUploadWarning()
  const leave = useMutation({ mutationFn: signOut, onSuccess: () => setUser(client, null) })

  return (
    <>
      <header className="topbar">
        <Link to="/" className="wordmark">
          study_padi
        </Link>
        <span className="account">{user?.email}</span>
        <button
          type="button"
          onClick={() => !leave.isPending && leave.mutate()}
          aria-disabled={leave.isPending}
        >
          Sign out
        </button>
      </header>
      <main className="app">
        {leave.error && (
          <p className="alert" role="alert">
            {leave.error.message}
          </p>
        )}
        <PageHeading>{title}</PageHeading>
        {children}
      </main>
    </>
  )
}
