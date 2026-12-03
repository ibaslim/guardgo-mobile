import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { ENDPOINTS } from '@/constants/endpoints';
import { api, getAccessToken, getApiUrl, subscribeSession } from '@/services/api';
import type { DocumentKind } from '@/types/document';
import type { UploadedFile } from '@/types/guard-onboarding';
import type { PickedImage } from '@/types/image';

// Same limit as the server (`upload_tenant_*_document`): 10 MB, images or PDF.
export const DOCUMENT_MAX_MB = 10;

type UploadResponse = {
  file_id: string;
  file_name: string | null;
  mime_type: string;
  size: number;
  file_url: string;
};

const basePath = (kind: DocumentKind) => ENDPOINTS.tenant.files[kind];

function imageType(image: PickedImage) {
  if (image.mimeType) return image.mimeType;
  if (/\.png$/i.test(image.uri)) return 'image/png';
  if (/\.jpe?g$/i.test(image.uri)) return 'image/jpeg';
  return null;
}

/** A reason the picture can't be uploaded, or null when it is fine. Checked before sending. */
export function checkDocument(image: PickedImage): string | null {
  const type = imageType(image);
  if (!type || !type.startsWith('image/')) return 'Only pictures can be uploaded for now.';
  if (image.fileSize !== null && image.fileSize > DOCUMENT_MAX_MB * 1024 * 1024) {
    return `The file must be smaller than ${DOCUMENT_MAX_MB} MB. Choose a smaller one.`;
  }
  return null;
}

/** Uploads a picked picture: multipart form data with the file in the `file` field. */
export async function uploadDocument(kind: DocumentKind, image: PickedImage): Promise<UploadedFile> {
  const body = new FormData();
  // Expo's fetch sends a File (name and type come from the picked file) and rejects { uri, name, type } objects.
  body.append('file', new File(image.uri) as unknown as Blob);

  const response = await api.post<UploadResponse>(basePath(kind), body);
  return {
    id: response.file_id,
    url: response.file_url,
    name: response.file_name ?? 'Document',
    mimeType: response.mime_type,
    size: response.size,
  };
}

export function deleteDocument(kind: DocumentKind, fileId: string) {
  return api.delete<unknown>(`${basePath(kind)}/${fileId}`);
}

/**
 * Where to load a saved document from. The file route only checks that an `access_token` cookie is
 * present, and the app signs in with a bearer token, so the cookie is sent by hand (same as the logo).
 */
export function documentSource(file: UploadedFile): { uri: string; headers?: Record<string, string> } {
  const token = getAccessToken();
  return {
    uri: `${getApiUrl()}${file.url}`,
    headers: token ? { Cookie: `access_token=${token}` } : undefined,
  };
}

/**
 * Documents downloaded to open in another app: IDs and licences, so they must not stay on the phone.
 * They aren't deleted right after sharing, because the viewer may still be reading the file then.
 * Instead the folder is emptied before the next download, on sign-out, and when the app starts.
 */
// Created on first use, not at import: the release export also loads this module for web, where
// expo-file-system can't construct a Directory.
let downloads: Directory | null = null;
function downloadsDir() {
  downloads ??= new Directory(Paths.cache, 'documents');
  return downloads;
}

function clearDownloadedDocuments() {
  if (Platform.OS === 'web') return;
  try {
    const dir = downloadsDir();
    if (dir.exists) dir.delete();
  } catch {
    // Tried again at the next download, sign-out or launch.
  }
}

// Left over from the last run (the app may have been closed while a document was open).
clearDownloadedDocuments();

// Signed out, whether by logout or an expired session: the next person must not find these files.
subscribeSession(() => {
  if (getAccessToken() === null) clearDownloadedDocuments();
});

/**
 * Downloads a saved document to the app's cache and opens it in the phone's own viewer (the share
 * sheet), for files the app can't draw itself, such as a PDF. Throws when it can't be fetched or opened.
 */
export async function openDocumentExternally(file: UploadedFile): Promise<void> {
  const { uri, headers } = documentSource(file);
  const isPdf = file.mimeType === 'application/pdf';
  // Only the document being opened stays on the phone: the one opened before it goes now.
  clearDownloadedDocuments();
  const dir = downloadsDir();
  dir.create({ intermediates: true, idempotent: true });
  const target = new File(dir, `document-${file.id}${isPdf ? '.pdf' : ''}`);

  const saved = await File.downloadFileAsync(uri, target, { headers });
  if (!(await Sharing.isAvailableAsync())) throw new Error('Opening files is not available on this device.');
  await Sharing.shareAsync(saved.uri, { mimeType: file.mimeType || undefined, dialogTitle: file.name });
}
