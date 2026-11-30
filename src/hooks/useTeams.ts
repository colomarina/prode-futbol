import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { queryKeys } from '../lib/queryKeys'
import type { TeamSummary } from '../types/domain'

export const fetchTeams = async (): Promise<TeamSummary[]> => {
  const { data, error } = await supabase
    .from('teams')
    .select('id, name, slug, logo_url')
    .order('name', { ascending: true })
  if (error) throw error
  return data || []
}

export const useTeams = () => {
  const { data, isPending, error } = useQuery({
    queryKey: queryKeys.teams(),
    queryFn: fetchTeams,
    staleTime: 5 * 60 * 1000,
  })

  const teams = useMemo(() => data ?? [], [data])

  return { teams, loading: isPending, error: error ? error.message : null }
}
