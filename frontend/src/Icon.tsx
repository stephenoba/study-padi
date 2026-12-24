/** Drawn on a 24 by 24 grid, as outlines in the color of the text next to them. */
const SHAPES = {
  dashboard: 'M4 4h7v9H4zM15 4h5v5h-5zM15 13h5v7h-5zM4 17h7v3H4z',
  add: 'M12 5v14M5 12h14',
  course: 'M12 6.5C10 5 7 4.5 3 4.5v13c4 0 7 .5 9 2 2-1.5 5-2 9-2v-13c-4 0-7 .5-9 2zM12 6.5v13',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6L6 18',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  newTab: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  info: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8v.01',
  signOut: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H10',
  ready: 'M20 12a8 8 0 1 1-4-6.93M9 11l3 3 8-8',
  reading: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  failed: 'M12 4L2.5 20h19zM12 10v4M12 17v.01',
  empty: 'M14 3H6v18h12V7zM14 3v4h4',
}

export type IconName = keyof typeof SHAPES

/** Always decoration: the text or label of what it sits in says the same. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={SHAPES[name]} />
    </svg>
  )
}
