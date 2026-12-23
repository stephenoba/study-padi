import { useEffect, useRef } from 'react'

/** The page's title, in the tab and on screen. */
export function PageHeading({ children }: { children: string }) {
  const heading = useRef<HTMLHeadingElement>(null)

  // Pages change without a page load, so keyboard and screen reader users would
  // otherwise be left on something that's gone.
  useEffect(() => heading.current?.focus(), [children])

  return (
    <>
      <title>{`${children} · study_padi`}</title>
      <h1 ref={heading} tabIndex={-1}>
        {children}
      </h1>
    </>
  )
}
