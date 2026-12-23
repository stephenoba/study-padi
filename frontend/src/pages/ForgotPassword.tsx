import { useState } from 'react'
import { Link, useLocation } from 'react-router'

import { requestPasswordReset } from '../api'
import { AuthForm } from '../AuthForm'
import { AuthPage } from '../AuthPage'
import { emailField } from '../fields'

export function ForgotPassword() {
  const state: unknown = useLocation().state
  const [sentTo, setSentTo] = useState<string>()

  if (sentTo) {
    return (
      <AuthPage
        title="Check your email"
        intro={
          <>
            If <strong>{sentTo}</strong> has an account, a link to choose a new password is on its
            way. It works once and expires in an hour.
          </>
        }
      >
        <ul className="links">
          <li>
            <button type="button" className="link" onClick={() => setSentTo(undefined)}>
              Use a different email
            </button>
          </li>
          <li>
            <Link to="/login" state={state}>
              Back to sign in
            </Link>
          </li>
        </ul>
      </AuthPage>
    )
  }

  return (
    <AuthPage title="Reset your password" intro="Enter your email and we'll send you a link.">
      <AuthForm
        fields={[emailField]}
        submitLabel="Send link"
        onSubmit={async ({ email = '' }) => {
          await requestPasswordReset(email)
          setSentTo(email)
        }}
      />
      <ul className="links">
        <li>
          <Link to="/login" state={state}>
            Back to sign in
          </Link>
        </li>
      </ul>
    </AuthPage>
  )
}
