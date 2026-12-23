import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'

import { type Credentials, signIn } from '../api'
import { AuthForm } from '../AuthForm'
import { AuthPage } from '../AuthPage'
import { emailField } from '../fields'
import { setUser } from '../session'

export function SignIn() {
  const client = useQueryClient()
  const state: unknown = useLocation().state

  return (
    <AuthPage title="Sign in">
      <AuthForm
        fields={[
          emailField,
          {
            name: 'password',
            label: 'Password',
            type: 'password',
            autoComplete: 'current-password',
          },
        ]}
        submitLabel="Sign in"
        onSubmit={async (values) => setUser(client, await signIn(values as unknown as Credentials))}
      />
      <ul className="links">
        <li>
          <Link to="/forgot-password" state={state}>
            Forgot your password?
          </Link>
        </li>
        <li>
          New here?{' '}
          <Link to="/signup" state={state}>
            Create an account
          </Link>
        </li>
      </ul>
    </AuthPage>
  )
}
