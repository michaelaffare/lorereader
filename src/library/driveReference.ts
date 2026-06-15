import type { DriveReferenceType, LibraryItem, TtsPreferences } from '../core/types'
import { createId } from '../utils/id'

const googleDocsPatterns = [
  { regex: /\/file\/d\/([a-zA-Z0-9_-]+)/, referenceType: 'file' as const },
  { regex: /\/folders\/([a-zA-Z0-9_-]+)/, referenceType: 'folder' as const },
  { regex: /\/document\/d\/([a-zA-Z0-9_-]+)/, referenceType: 'doc' as const },
  { regex: /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/, referenceType: 'sheet' as const },
  { regex: /\/presentation\/d\/([a-zA-Z0-9_-]+)/, referenceType: 'slide' as const },
]

export interface DriveReferenceInput {
  originalUrl: string
  displayPath: string
  displayName: string
  tags: string[]
  notes?: string
}

export function parseGoogleReference(url: string): {
  referenceType: DriveReferenceType
  driveFileId?: string
  driveFolderId?: string
} {
  for (const pattern of googleDocsPatterns) {
    const match = url.match(pattern.regex)
    if (match?.[1]) {
      if (pattern.referenceType === 'folder') {
        return {
          referenceType: pattern.referenceType,
          driveFolderId: match[1],
        }
      }
      return {
        referenceType: pattern.referenceType,
        driveFileId: match[1],
      }
    }
  }

  return {
    referenceType: 'unknown',
  }
}

export function buildDriveReferenceItem(input: DriveReferenceInput, tts: TtsPreferences): LibraryItem {
  const now = new Date().toISOString()
  const parsed = parseGoogleReference(input.originalUrl)

  return {
    id: createId('item_drive'),
    type: 'drive_reference',
    provider: 'google_drive',
    name: input.displayName || input.originalUrl,
    mimeType: 'text/uri-list',
    displayPath: input.displayPath || input.originalUrl,
    tags: input.tags,
    notes: input.notes,
    originalUrl: input.originalUrl,
    referenceType: parsed.referenceType,
    driveFileId: parsed.driveFileId,
    driveFolderId: parsed.driveFolderId,
    reading: {
      status: 'not_started',
      progressType: 'block_id',
      currentBlockId: null,
      currentOffset: 0,
      currentChapter: null,
      currentPage: null,
      lastOpenedAt: now,
    },
    tts,
    createdAt: now,
    updatedAt: now,
  }
}
