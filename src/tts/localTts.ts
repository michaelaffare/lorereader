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
  const maxAttempts = 3
  let lastError: Error | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => {
      controller.abort()
    }, 45000)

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

      const blob = await response.blob()
      if (blob.size < 128) {
        throw new Error('Local TTS returned an empty or invalid audio payload')
      }

      if (!blob.type || blob.type === 'application/octet-stream') {
        return new Blob([blob], { type: 'audio/wav' })
      }

      return blob
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown local TTS error'
      lastError = new Error(`Attempt ${attempt}/${maxAttempts}: ${message}`)

      if (attempt < maxAttempts) {
        await new Promise((resolve) => window.setTimeout(resolve, attempt * 400))
      }
    } finally {
      window.clearTimeout(timeoutId)
    }
  }

  throw lastError ?? new Error('Local TTS failed after multiple attempts')
}
