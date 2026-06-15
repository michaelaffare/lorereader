import { db } from './db'
import type {
  AppSettings,
  Checkpoint,
  LibraryItem,
  LibraryManifest,
  OcrMetadata,
  TtsPreferences,
} from '../core/types'
import { createId } from '../utils/id'

const defaultTts: TtsPreferences = {
  voiceId: 'default',
  speed: 1,
  pitch: 1,
  volume: 1,
  mode: 'browser',
  localServerUrl: 'http://localhost:5050',
}

export async function getOrCreateSettings(): Promise<AppSettings> {
  const current = await db.settings.get('settings')
  if (current) {
    return current
  }
  const initial: AppSettings = {
    id: 'settings',
    tts: defaultTts,
    ocrDefaultLanguage: 'eng',
  }
  await db.settings.put(initial)
  return initial
}

export async function listLibraryItems(): Promise<LibraryItem[]> {
  return db.libraryItems.orderBy('updatedAt').reverse().toArray()
}

export async function saveLibraryItem(item: LibraryItem): Promise<void> {
  await db.libraryItems.put(item)
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await db.settings.put(settings)
}

export async function listCheckpoints(libraryItemId: string): Promise<Checkpoint[]> {
  return db.checkpoints.where('libraryItemId').equals(libraryItemId).reverse().sortBy('updatedAt')
}

export async function upsertCheckpoint(checkpoint: Checkpoint): Promise<void> {
  await db.checkpoints.put(checkpoint)
}

export async function deleteCheckpoint(checkpointId: string): Promise<void> {
  await db.checkpoints.delete(checkpointId)
}

export async function exportManifest(): Promise<LibraryManifest> {
  const [items, settings, checkpoints, docs] = await Promise.all([
    db.libraryItems.toArray(),
    getOrCreateSettings(),
    db.checkpoints.toArray(),
    db.documents.toArray(),
  ])

  const checkpointsByItem = new Map<string, Checkpoint[]>()
  for (const checkpoint of checkpoints) {
    const existing = checkpointsByItem.get(checkpoint.libraryItemId) ?? []
    existing.push(checkpoint)
    checkpointsByItem.set(checkpoint.libraryItemId, existing)
  }

  const ocrMetadata: Record<string, OcrMetadata | undefined> = {}
  for (const doc of docs) {
    ocrMetadata[doc.id] = doc.ocrMetadata
  }

  return {
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    privacy: {
      noLogin: true,
      noGoogleAuth: true,
      localOnlyProcessing: true,
    },
    libraryItems: items.map((item) => ({
      ...item,
      checkpoints: checkpointsByItem.get(item.id) ?? [],
    })),
    ttsPreferences: settings.tts,
    ocrMetadata,
  }
}

function normalizeImportedItem(item: LibraryItem): LibraryItem {
  const now = new Date().toISOString()
  return {
    ...item,
    id: item.id || createId('item'),
    tags: Array.isArray(item.tags) ? item.tags : [],
    reading: item.reading,
    tts: item.tts ?? defaultTts,
    createdAt: item.createdAt ?? now,
    updatedAt: now,
  }
}

export function validateManifest(raw: unknown): raw is LibraryManifest {
  if (!raw || typeof raw !== 'object') {
    return false
  }
  const maybeManifest = raw as Partial<LibraryManifest>
  return (
    maybeManifest.version === '1.0.0' &&
    Array.isArray(maybeManifest.libraryItems) &&
    !!maybeManifest.ttsPreferences
  )
}

export async function importManifest(manifest: LibraryManifest): Promise<{ added: number; merged: number }> {
  let added = 0
  let merged = 0

  for (const imported of manifest.libraryItems) {
    const checkpoints = imported.checkpoints ?? []
    const existing = await db.libraryItems.get(imported.id)
    let item = normalizeImportedItem(imported)

    if (existing) {
      merged += 1
      item = {
        ...existing,
        ...item,
        updatedAt: new Date().toISOString(),
      }
    } else {
      added += 1
    }

    await db.libraryItems.put(item)

    for (const checkpoint of checkpoints) {
      const checkpointId = checkpoint.checkpointId || createId('checkpoint')
      await db.checkpoints.put({
        ...checkpoint,
        checkpointId,
        libraryItemId: item.id,
        updatedAt: new Date().toISOString(),
      })
    }
  }

  const settings = await getOrCreateSettings()
  await db.settings.put({
    ...settings,
    tts: manifest.ttsPreferences ?? settings.tts,
  })

  return { added, merged }
}
