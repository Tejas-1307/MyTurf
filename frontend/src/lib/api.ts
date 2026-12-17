const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

let refreshInFlight: Promise<string | null> | null = null

function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
      .then(async (response) => {
        if (response.status === 401) return null
        if (!response.ok) throw new Error(`Token refresh failed: ${response.status}`)

        const data = (await response.json()) as { access_token?: string }
        if (!data.access_token) throw new Error('Token refresh returned no access token')

        localStorage.setItem('turfos_token', data.access_token)
        return data.access_token
      })
      .finally(() => {
        refreshInFlight = null
      })
  }
  return refreshInFlight
}

function redirectToLogin() {
  localStorage.removeItem('turfos_token')
  if (window.location.pathname !== '/owner/login') {
    window.location.assign('/owner/login')
  }
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const send = (token: string | null) => {
    const headers = new Headers(init.headers)
    if (token) headers.set('Authorization', `Bearer ${token}`)

    return fetch(input, {
      ...init,
      headers,
      credentials: init.credentials ?? 'include',
    })
  }

  const currentToken = localStorage.getItem('turfos_token')
  const response = await send(currentToken)
  if (response.status !== 401) return response
  if (!currentToken) {
    redirectToLogin()
    return response
  }

  const refreshedToken = await refreshAccessToken()
  if (!refreshedToken) {
    redirectToLogin()
    return response
  }

  const retryResponse = await send(refreshedToken)
  if (retryResponse.status === 401) redirectToLogin()
  return retryResponse
}
