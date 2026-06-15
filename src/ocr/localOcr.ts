export interface LocalOcrHealth {
  status: string
  engine: string
  languages: string[]
}

export interface LocalOcrResult {
  text: string
  confidence: number
}

export async function checkLocalOcrHealth(baseUrl: string): Promise<LocalOcrHealth> {
  const response = await fetch(`${baseUrl}/health`)
  if (!response.ok) {
    throw new Error('Health check failed')
  }
  return (await response.json()) as LocalOcrHealth
}

export async function requestLocalOcr(
  baseUrl: string,
  file: Blob,
  language: string,
): Promise<LocalOcrResult> {
  const body = new FormData()
  body.append('file', file, 'ocr-input.png')
  body.append('language', language)

  const response = await fetch(`${baseUrl}/ocr`, {
    method: 'POST',
    body,
  })

  if (!response.ok) {
    throw new Error('Local OCR request failed')
  }

  return (await response.json()) as LocalOcrResult
}
