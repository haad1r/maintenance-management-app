import type { FileRef } from '@shared/contracts/common';
import type { PublicFile } from '@shared/contracts/portal';
import { ApiError, withSession } from '../../api';

/** Sends one file, reporting how much has been sent from 0 to 1. */
export const uploadFile = (file: File, onProgress: (part: number) => void, signal: AbortSignal): Promise<FileRef> => withSession(() => send<FileRef>('/files', file, onProgress, signal));

/** For portals, which only confirm that a file arrived. It is then shown from the person's own copy. */
export async function uploadPublicly(path: string, file: File, onProgress: (part: number) => void, signal: AbortSignal): Promise<FileRef> {
  const { id, name } = await send<PublicFile>(path, file, onProgress, signal);
  const url = URL.createObjectURL(file);
  return { id, name, type: file.type, size: file.size, url, thumbnailUrl: url };
}

function send<T>(path: string, file: File, onProgress: (part: number) => void, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `/api/v1${path}`);
    request.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    request.onload = () => {
      let body: any = null;
      try {
        body = JSON.parse(request.responseText);
      } catch {
        // Handled below as a failure without details.
      }
      if (request.status >= 200 && request.status < 300 && body) resolve(body);
      else reject(new ApiError(body?.error?.code ?? 'internal', body?.error?.message ?? 'This file could not be uploaded. Please try again.'));
    };
    request.onerror = () => reject(new ApiError('offline', 'The connection was lost. Please try again.'));
    request.onabort = () => reject(new ApiError('cancelled', 'The upload was cancelled.'));
    signal.addEventListener('abort', () => request.abort());
    const form = new FormData();
    form.append('file', file);
    request.send(form);
  });
}
