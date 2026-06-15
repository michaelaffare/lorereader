import type { NormalizedBlock, NormalizedDocument } from '../core/types'
import { createId } from '../utils/id'

export async function parseTxtFile(file: File): Promise<NormalizedDocument> {
  const text = await file.text()
  const blocks = text
    .split(/\n\s*\n/g)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map<NormalizedBlock>((paragraph) => ({
      id: createId('block'),
      text: paragraph,
    }))

  const now = new Date().toISOString()
  return {
    id: createId('doc'),
    title: file.name,
    mimeType: file.type || 'text/plain',
    sourceType: 'txt',
    blocks,
    createdAt: now,
    updatedAt: now,
  }
}
