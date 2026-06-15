export interface LocalTtsHealth {
  status: string
  engine: string
  voices: Array<{ id: string; name: string }>
}

export async function checkLocalTtsHealth(baseUrl: string): Promise<LocalTtsHealth> {
  const response = await fetch(`${baseUrl}/health`)
  if (!response.ok) {
    throw new Error('Health check failed')
  }
  return (await response.json()) as LocalTtsHealth
}

export async function requestLocalTtsAudio(
  baseUrl: string,
  text: string,
  voice: string,
  speed: number,
): Promise<Blob> {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => {
    controller.abort()
  }, 15000)

  try {
    const response = await fetch(`${baseUrl}/tts`, {
      method: 'POST',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text,
        voice,
        speed,
      }),
    })

    if (!response.ok) {
      throw new Error(`Local TTS request failed (${response.status})`)
    }

    return await response.blob()
  } finally {
    window.clearTimeout(timeoutId)
  }
}
