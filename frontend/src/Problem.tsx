/**
 * Something that didn't load, with a way to ask again. While asking there is no error, and the
 * button can stay, so it keeps the focus.
 */
export function Problem({ error, retry }: { error: Error | null; retry: () => void }) {
  return (
    <div className="problem">
      {error && (
        <p className="alert" role="alert">
          {error.message}
        </p>
      )}
      <button type="button" className="primary" onClick={retry}>
        Try again
      </button>
    </div>
  )
}
