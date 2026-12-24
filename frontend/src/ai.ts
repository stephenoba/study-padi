import { type QueryClient, useQuery } from '@tanstack/react-query'

import { downloadModel, getAISettings, getLocalModels, type OllamaModel } from './api'
import { currentUserId } from './session'

export const AI_SETTINGS = ['ai-settings']
const LOCAL_MODELS = ['local-models']

export const useAISettings = () =>
  useQuery({
    queryKey: AI_SETTINGS,
    queryFn: ({ client }) => getAISettings(currentUserId(client)),
  })

/** Which local models are there. Asks again every two seconds while any are on their way. */
export const useLocalModels = () =>
  useQuery({
    queryKey: LOCAL_MODELS,
    queryFn: getLocalModels,
    refetchInterval: ({ state }) =>
      state.data?.some((model) => model.status === 'downloading') ? 2000 : false,
  })

export async function startDownload(client: QueryClient, model: OllamaModel) {
  await downloadModel(model)
  await client.invalidateQueries({ queryKey: LOCAL_MODELS })
}
