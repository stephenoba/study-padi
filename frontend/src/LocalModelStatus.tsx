import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'

import { startDownload, useLocalModels } from './ai'
import type { OllamaModel } from './api'
import { focusIfLost } from './focus'
import { MODELS } from './models'

/**
 * Whether a local model is downloaded, with a way to get it. With `quiet`, a model that was there
 * all along isn't mentioned.
 */
export function LocalModelStatus({ model, quiet = false }: { model: OllamaModel; quiet?: boolean }) {
  const id = useId()
  const status = useRef<HTMLParagraphElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const checkAgain = useRef<HTMLButtonElement>(null)
  const client = useQueryClient()
  const { data, error, errorUpdateCount, isFetching, refetch } = useLocalModels()
  const { name, size } = MODELS.ollama.find((option) => option.id === model)!
  const state = data?.find((local) => local.model === model)

  /** What was true when the download was asked for. A refusal is old news once this changes. */
  const now = `${model} ${state?.status} ${state?.error}`
  const start = useMutation<void, Error, string>({ mutationFn: () => startDownload(client, model) })
  const refusal = start.variables === now ? start.error?.message : undefined
  const problem = refusal ?? error?.message ?? state?.error

  // The model that wasn't there, or couldn't be asked for, so that its arrival is told.
  const [awaited, setAwaited] = useState<OllamaModel>()
  if ((error || (state && state.status !== 'ready')) && awaited !== model) setAwaited(model)

  return (
    <div className="local-model">
      <p role="status" id={id} ref={status} tabIndex={-1}>
        {state?.status === 'ready' && (!quiet || awaited === model) && `${name} is downloaded.`}
        {state?.status === 'missing' && `${name} isn't downloaded yet.`}
        {state?.status === 'downloading' &&
          `Downloading ${name}. This can take a while, and goes on if you leave this page.`}
      </p>
      {state?.status === 'downloading' && (
        <div className="progress">
          <progress max={100} value={state.progress} aria-labelledby={id} />
          <span aria-hidden="true">{state.progress}%</span>
        </div>
      )}
      {problem && (
        <p className="alert" role="alert">
          {problem}
        </p>
      )}
      {(error || (!data && errorUpdateCount > 0)) && (
        <button
          type="button"
          className="secondary"
          ref={checkAgain}
          aria-disabled={isFetching}
          onClick={() =>
            void refetch().then(({ isSuccess }) => {
              if (isSuccess) focusIfLost(status, checkAgain)
            })
          }
        >
          Check again
        </button>
      )}
      {(state?.status === 'missing' || state?.status === 'failed') && (
        <button
          type="button"
          className="secondary"
          ref={button}
          aria-disabled={start.isPending}
          onClick={() => {
            if (!start.isPending) start.mutate(now, { onSuccess: () => focusIfLost(status, button) })
          }}
        >
          {state.status === 'failed' ? 'Try the download again' : `Download ${name} (${size})`}
        </button>
      )}
    </div>
  )
}
