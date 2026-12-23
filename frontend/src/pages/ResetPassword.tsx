import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import { confirmPasswordReset } from '../api'
import { AuthForm } from '../AuthForm'
import { AuthPage } from '../AuthPage'
import { newPasswordField } from '../fields'
import { forgetUser } from '../session'

interface ResetLink {
  uid: string
  token: string
}

export function ResetPassword() {
  const navigate = useNavigate()
  const location = useLocation()
  const saved = location.state as { link?: ResetLink } | null
  const params = new URLSearchParams(location.hash.slice(1))
  const uid = params.get('uid')
  const token = params.get('token')
  const link = uid && token ? { uid, token } : saved?.link

  // Take the token out of the address bar and history, where others could see it.
  useEffect(() => {
    if (uid && token) {
      void navigate('/reset-password', { replace: true, state: { link: { uid, token } } })
    }
  }, [uid, token, navigate])

  if (!link) {
    return (
      <AuthPage
        title="This link is incomplete"
        intro="Open the link from your email again, or ask for a new one."
      >
        <ul className="links">
          <li>
            <Link to="/forgot-password">Send a new link</Link>
          </li>
        </ul>
      </AuthPage>
    )
  }

  // A second link opened in this tab doesn't reload the page, so the key starts it afresh.
  return <ChoosePassword key={link.token} link={link} />
}

function ChoosePassword({ link }: { link: ResetLink }) {
  const client = useQueryClient()
  const [done, setDone] = useState(false)

  if (done) {
    return (
      <AuthPage title="Password changed" intro="You can sign in with your new password now.">
        <ul className="links">
          <li>
            <Link to="/login" replace>
              Go to sign in
            </Link>
          </li>
        </ul>
      </AuthPage>
    )
  }

  return (
    <AuthPage title="Choose a new password" intro="You'll be signed out on all your devices.">
      <AuthForm
        fields={[{ ...newPasswordField, label: 'New password' }]}
        submitLabel="Save password"
        onSubmit={async ({ password = '' }) => {
          await confirmPasswordReset({ ...link, password })
          forgetUser(client) // this browser may have just been signed out too
          setDone(true)
        }}
      />
      <ul className="links">
        <li>
          <Link to="/forgot-password">Send a new link</Link>
        </li>
      </ul>
    </AuthPage>
  )
}
