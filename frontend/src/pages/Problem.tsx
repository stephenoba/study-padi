import { Link } from 'react-router'

import { AuthPage } from '../AuthPage'

export function ServerProblem({ retry }: { retry: () => void }) {
  return (
    <AuthPage
      title="Can't load study_padi"
      intro="The server isn't answering. Check your connection, then try again."
    >
      <button type="button" className="primary" onClick={retry}>
        Try again
      </button>
    </AuthPage>
  )
}

export function NotFound() {
  return (
    <AuthPage title="Page not found" intro="The address may be mistyped, or the page has moved.">
      <ul className="links">
        <li>
          <Link to="/">Go to your courses</Link>
        </li>
      </ul>
    </AuthPage>
  )
}

export function Crashed() {
  return (
    <AuthPage title="Something broke" intro="That's our fault, not yours. Reloading usually helps.">
      <button type="button" className="primary" onClick={() => window.location.reload()}>
        Reload the page
      </button>
    </AuthPage>
  )
}
