import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'

import type { Cost, Estimate } from './api'

interface Work<Values, Result> {
  /** What it would cost. */
  estimate: (values: Values) => Promise<Estimate>
  /** Starts it, with the model whose cost was agreed to. */
  start: (values: Values, model: string) => Promise<Result>
  /** Runs once it started, unless the student has left the page. */
  onStarted: (result: Result) => void
}

/** Start something a model writes. If that costs money, `asked` holds what to agree to first. */
export function useAgreement<Values, Result>({ estimate, start, onStarted }: Work<Values, Result>) {
  const [asked, setAsked] = useState<{ values: Values; model: string; cost: Cost }>()
  const work = useMutation({
    mutationFn: async ({ values, agreed }: { values: Values; agreed?: string }) => {
      if (agreed) return { result: await start(values, agreed) }
      const { model, cost } = await estimate(values)
      return cost ? { asked: { values, model, cost } } : { result: await start(values, model) }
    },
  })

  function send(values: Values, agreed?: string) {
    if (work.isPending) return
    work.mutate(
      { values, agreed },
      {
        onSuccess: (answer) => {
          if (answer.asked) setAsked(answer.asked)
          else onStarted(answer.result)
        },
      },
    )
  }

  return {
    begin: (values: Values) => send(values),
    agree: () => asked && send(asked.values, asked.model),
    forget: () => setAsked(undefined),
    asked,
    isPending: work.isPending,
    error: work.error,
  }
}
