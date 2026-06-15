import type { OcrMetadata } from '../core/types'

export interface BrowserOcrResult {
  text: string
  metadata: OcrMetadata
}

export async function runBrowserOcr(
  imageFile: File,
  language: string,
  onProgress?: (value: number) => void,
): Promise<BrowserOcrResult> {
  const Tesseract = await import('tesseract.js')

  const result = await Tesseract.recognize(imageFile, language, {
    logger(message) {
      if (message.status === 'recognizing text') {
        onProgress?.(message.progress)
      }
    },
  })

  return {
    text: result.data.text,
    metadata: {
      source: 'browser',
      language,
      confidence: result.data.confidence / 100,
      processedAt: new Date().toISOString(),
    },
  }
}
