import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'

import { ApiError } from './api'

export function createQueryClient() {
  // If someone's session ended, check again who is signed in. The guards then send them to
  // sign in. A wrong password is a 401 too, but nobody is signed in at that point.
  const onError = (error: Error) => {
    if (error instanceof ApiError && error.status === 401 && client.getQueryData(['user'])) {
      void client.invalidateQueries({ queryKey: ['user'] })
    }
  }
  const client = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        // Trying again helps with a dropped connection, not with a refused request.
        retry: (failures, error) =>
          failures < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      },
    },
  })
  return client
}
