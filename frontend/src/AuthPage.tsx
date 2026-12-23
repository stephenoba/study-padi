import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { PageHeading } from './PageHeading'

interface Props {
  title: string
  intro?: ReactNode
  children: ReactNode
}

/** The frame around every page that works without signing in. */
export function AuthPage({ title, intro, children }: Props) {
  return (
    <div className="auth">
      <main>
        <Link to="/" className="wordmark">
          study_padi
        </Link>
        <div className="auth-body">
          <PageHeading>{title}</PageHeading>
          {intro && <p className="intro">{intro}</p>}
          {children}
        </div>
      </main>
      <NotesToCards />
    </div>
  )
}

/** Highlighted notes turning into flash cards, which is what the app does. */
function NotesToCards() {
  const line = (y: number, width: number) => <path key={y} d={`M112 ${y}h${width}`} />
  return (
    <div className="picture" aria-hidden="true">
      <svg viewBox="0 0 520 620" fill="none">
        <g transform="rotate(-5 230 290)">
          <path className="shade" d="M74 66h308v436H74z" />
          <path className="paper" d="M60 50h308v436H60z" />
          <path className="margin" d="M96 50v436" />
          <path className="mark" d="M106 141h196v24H106zM106 285h232v24H106zM106 317h120v24H106z" />
          <g className="ink-lines">
            {[line(105, 150), line(153, 184), line(185, 222), line(217, 206), line(249, 90)]}
            {[line(297, 220), line(329, 108), line(361, 214), line(393, 190), line(425, 130)]}
          </g>
        </g>
        <g transform="rotate(7 350 440)">
          <rect className="shade" x="212" y="352" width="270" height="176" rx="16" />
          <rect className="card-back" x="222" y="318" width="270" height="176" rx="16" />
          <rect className="card" x="200" y="338" width="270" height="176" rx="16" />
          <path className="question" d="M311 404c0-34 50-32 50-2 0 22-25 20-25 42" />
          <circle className="dot" cx="336" cy="466" r="6" />
        </g>
      </svg>
    </div>
  )
}
