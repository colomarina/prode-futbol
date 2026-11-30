const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer'

export async function fetchScoreboard(league: string, day?: string): Promise<unknown> {
  const url = `${ESPN_BASE}/${league}/scoreboard${day ? `?dates=${day}` : ''}`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`ESPN respondió ${response.status}`)
  return response.json()
}
