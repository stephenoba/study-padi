import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'

import { type Credentials, signUp } from '../api'
import { AuthForm } from '../AuthForm'
import { AuthPage } from '../AuthPage'
import { emailField, newPasswordField } from '../fields'
import { setUser } from '../session'

export function SignUp() {
  const client = useQueryClient()
  const state: unknown = useLocation().state

  return (
    <AuthPage
      title="Create your account"
      intro="Turn your own notes into pages to learn from, flash cards and test questions."
    >
      <AuthForm
        fields={[emailField, newPasswordField]}
        submitLabel="Create account"
        onSubmit={async (values) => setUser(client, await signUp(values as unknown as Credentials))}
      />
      <ul className="links">
        <li>
          Already have an account?{' '}
          <Link to="/login" state={state}>
            Sign in
          </Link>
        </li>
      </ul>
    </AuthPage>
  )
}
