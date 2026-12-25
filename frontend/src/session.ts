import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'

import { ApiError, getUser, type User } from './api'

const KEY = ['user']

/** Store who is signed in, after signing in or out. */
export async function setUser(client: QueryClient, user: User | null) {
  // A check that started earlier may still be on its way, with the old answer.
  await client.cancelQueries({ queryKey: KEY })
  dropOtherData(client, user)
  client.setQueryData(KEY, user)
}

/** If the user changed, remove everything loaded for the last one. */
function dropOtherData(client: QueryClient, user: User | null) {
  if (client.getQueryData<User | null>(KEY)?.id === user?.id) return
  client.removeQueries({ predicate: (query) => query.queryKey[0] !== KEY[0] })
  // Kept while signed out, so the same person can see what wasn't sent.
  if (user) client.getMutationCache().findAll({ mutationKey: ['upload'] }).forEach((upload) => {
    if (upload.options.mutationKey?.[1] !== user.id) client.getMutationCache().remove(upload)
  })
}

/** Who the page on screen was drawn for. */
export function currentUserId(client: QueryClient): number {
  const user = client.getQueryData<User | null>(KEY)
  if (!user) throw new ApiError(401, 'You were signed out.')
  return user.id
}

/** Whether a page drawn for this user is still theirs, for work that ends after a while. */
export const isCurrentUser = (client: QueryClient, userId: number) =>
  client.getQueryData<User | null>(KEY)?.id === userId

/** Ask again who is signed in, unless that was moments ago. For when the page changes. */
export function recheckUser(client: QueryClient) {
  void client.refetchQueries({ queryKey: KEY, stale: true }, { cancelRefetch: false })
}

/** Drop everything loaded, and make the next page ask the server who is signed in. */
export async function forgetUser(client: QueryClient) {
  // A check that started earlier may still be on its way, with the old answer.
  await client.cancelQueries({ queryKey: KEY })
  client.removeQueries()
}

/** `data` is the user, null for a visitor, or undefined until it's known. */
export function useSession() {
  const client = useQueryClient()
  return useQuery({
    queryKey: KEY,
    // Several components ask at once on each page load. Coming back to the tab always checks.
    staleTime: 5_000,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) => {
      const user = await getUser(signal)
      signal.throwIfAborted()
      dropOtherData(client, user) // another tab may have signed in as someone else
      return user
    },
  })
}
