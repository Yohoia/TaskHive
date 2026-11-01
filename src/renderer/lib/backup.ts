// TaskHive-only backup/restore client (server src/server/backup.ts). The original Todos app keeps
// its data in its cloud and has no user-facing backup, so nothing here is taken from it.
// Backup: POST the password, then save the prepared file through the normal download path (the
// Electron will-download save dialog, src/main/services/downloads.ts). Restore: the picked file is
// streamed as the raw request body (no FormData copy, no size cap); the password travels in a
// header as base64 UTF-8, so it never appears in a URL.
import { api, ApiError } from './api';
import { downloadUrl } from './attachments';

export interface WorktreeOutcome { buildId: string; todoId: string; outcome: 'recreated' | 'repository_missing' | 'branch_missing' | 'branch_checked_out' | 'failed'; branchMoved?: boolean }
export interface LastRestore { restoredAt: number; backupCreatedAt: number | null; safetyCopyPath: string; sourceDataDir: string | null; worktrees: { recreated: number; missing: number; items: WorktreeOutcome[] } }
export interface PendingRestore { safetyCopyPath: string; backupCreatedAt: number | null; stagedAt: number; files: number; bytes: number }
export interface BackupInfo {
  kdf: { name: string; N: number; r: number; p: number }; cipher: string; minPasswordLength: number; extension: string;
  phase: 'idle' | 'creating' | 'restoring' | 'pending'; pending: PendingRestore | null; lastRestore: LastRestore | null; backupsDir: string; canRelaunch: boolean;
}
export interface CreatedBackup { name: string; size: number; createdAt: number; downloadUrl: string }
export interface StagedRestore extends PendingRestore { ok: true; restart: 'relaunching' | 'restart_required' }

export const fetchBackupInfo = () => api<BackupInfo>('/api/local/backup');
// scrypt alone takes about half a second; a large data dir takes longer to pack.
export const createBackup = (password: string, confirmPassword: string) =>
  api<CreatedBackup>('/api/local/backup', { method: 'POST', body: { password, confirmPassword }, timeoutMs: 30 * 60 * 1000 });
export const saveBackup = (created: CreatedBackup) => downloadUrl(created.downloadUrl);
export const cancelRestore = () => api<{ ok: true }>('/api/local/backup/restore/cancel', { method: 'POST', body: {} });

const base64Utf8 = (text: string) => { let binary = ''; for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte); return btoa(binary); };
export async function restoreBackup(file: File, password: string): Promise<StagedRestore> {
  const res = await fetch('/api/local/backup/restore', { method: 'POST', body: file,
    headers: { 'Content-Type': 'application/octet-stream', 'X-TaskHive-Backup-Password': base64Utf8(password) } });
  const payload = (await res.json().catch(() => null)) as (StagedRestore & { error?: string }) | null;
  if (!res.ok || !payload) throw new ApiError(res.status, payload?.error, payload);
  return payload;
}

export function pickBackupFile(extension: string): Promise<File | null> {
  return new Promise(resolve => {
    if (typeof document === 'undefined') return resolve(null);
    const input = document.createElement('input');
    input.type = 'file'; input.accept = extension;
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
