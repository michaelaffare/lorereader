export type Provider = 'local' | 'google_drive'

export type LibraryItemType = 'local_file' | 'drive_reference'

export type DriveReferenceType = 'file' | 'folder' | 'doc' | 'sheet' | 'slide' | 'unknown'

export type ReadingStatus = 'not_started' | 'in_progress' | 'completed'

export type ProgressType = 'block_id' | 'page_number' | 'offset'

export type TtsMode = 'browser' | 'local'

export interface NormalizedBlock {
  id: string
  text: string
  chapterId?: string
  chapterTitle?: string
  pageNumber?: number | null
}

export interface OcrMetadata {
  source: 'browser' | 'local'
  language: string
  confidence?: number
  processedAt: string
}

export interface NormalizedDocument {
  id: string
  title: string
  mimeType: string
  sourceType: 'txt' | 'pdf' | 'docx' | 'epub' | 'markdown' | 'html' | 'ocr'
  sourceFileId?: string
  blocks: NormalizedBlock[]
  ocrMetadata?: OcrMetadata
  createdAt: string
  updatedAt: string
}

export interface SourceFileRecord {
  id: string
  documentId: string
  fileName: string
  mimeType: string
  data: Blob
  createdAt: string
}

export interface ReadingProgress {
  status: ReadingStatus
  progressType: ProgressType
  currentBlockId: string | null
  currentOffset: number
  currentChapter: string | null
  currentPage: number | null
  lastOpenedAt: string
}

export interface TtsPreferences {
  voiceId: string
  speed: number
  pitch: number
  volume: number
  mode: TtsMode
  localServerUrl: string
}

export interface Checkpoint {
  checkpointId: string
  libraryItemId: string
  documentId: string
  title: string
  chapterId?: string
  chapterTitle?: string
  blockId: string
  pageNumber?: number | null
  textOffset?: number | null
  textPreview: string
  note?: string
  createdAt: string
  updatedAt: string
  playbackSpeed: number
  voiceId: string
}

export interface LibraryItem {
  id: string
  type: LibraryItemType
  provider: Provider
  name: string
  mimeType: string
  localDocumentId?: string
  displayPath: string
  tags: string[]
  notes?: string
  originalUrl?: string
  referenceType?: DriveReferenceType
  driveFileId?: string
  driveFolderId?: string
  reading: ReadingProgress
  tts: TtsPreferences
  createdAt: string
  updatedAt: string
}

export interface AppSettings {
  id: 'settings'
  tts: TtsPreferences
  ocrDefaultLanguage: string
}

export interface LibraryManifest {
  version: '1.0.0'
  exportedAt: string
  privacy: {
    noLogin: true
    noGoogleAuth: true
    localOnlyProcessing: true
  }
  libraryItems: Array<LibraryItem & { checkpoints: Checkpoint[] }>
  ttsPreferences: TtsPreferences
  ocrMetadata: Record<string, OcrMetadata | undefined>
}
