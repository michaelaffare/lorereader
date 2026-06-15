import type { NormalizedBlock, NormalizedDocument } from '../core/types'
import { createId } from '../utils/id'

function cleanContent(raw: string): string {
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function parseMarkdownOrHtml(file: File): Promise<NormalizedDocument> {
  const raw = await file.text()
  const normalized = cleanContent(raw)
  const blocks = normalized
    .split(/\n\s*\n|\.\s+/g)
    .map((text) => text.trim())
    .filter((text) => text.length > 0)
    .map<NormalizedBlock>((text) => ({
      id: createId('block'),
      text,
    }))

  const sourceType = file.type.includes('html') ? 'html' : 'markdown'
  const now = new Date().toISOString()

  return {
    id: createId('doc'),
    title: file.name,
    mimeType: file.type || 'text/plain',
    sourceType,
    blocks,
    createdAt: now,
    updatedAt: now,
  }
}
