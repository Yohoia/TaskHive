// Settings → General → Data (TaskHive-only; the original's settings have no data section because its
// data lives in its cloud). Built from the same settings rows as the original's General tab
// (InfoList/InfoRow, module 1139) and the shared Modal/TextField/Button primitives. Backup: a
// password (twice) → the server packs and encrypts → the normal save dialog. Restore: a backup file
// and its password → the server verifies and stages it → the app relaunches (or asks for a restart
// under `npm run server`). Server: src/server/backup.ts.
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Modal, TextField } from '../ui';
import { ErrorNotice, InfoList, InfoRow, LocalNote } from './rows';
import { cancelRestore, createBackup, fetchBackupInfo, pickBackupFile, restoreBackup, saveBackup, type BackupInfo, type CreatedBackup, type StagedRestore } from '../../lib/backup';
import { localizeApiError } from '../../lib/apiErrors';
import { formatBytes } from '../../lib/repository';
import { absoluteTime } from '../../lib/relTime';
import { useT } from '../../lib/i18n';

export function DataSettings() {
  const { t } = useT();
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [dialog, setDialog] = useState<'backup' | 'restore' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setInfo(await fetchBackupInfo()); setError(null); } catch (cause) { setError(localizeApiError(t, cause)); }
  }, [t]);
  useEffect(() => { void load(); }, [load]);
  const pending = info?.phase === 'pending' ? info.pending : null;
  const last = info?.lastRestore;
  return (
    <View className="gap-3">
      <Text className="px-1 text-xs font-medium text-content-secondary">{t('data_title')}</Text>
      <InfoList>
        <InfoRow label={t('data_backup')}>
          <Button small disabled={!info || !!pending} onPress={() => setDialog('backup')}>{t('data_backup_action')}</Button>
        </InfoRow>
        <InfoRow label={t('data_restore')} divided={false}>
          <Button small disabled={!info || !!pending} onPress={() => setDialog('restore')}>{t('data_restore_action')}</Button>
        </InfoRow>
      </InfoList>
      {error ? <ErrorNotice message={error} /> : null}
      {pending ? (
        <View className="gap-2 rounded-lg border border-line bg-surface-secondary px-3 py-2">
          <Text className="text-xs leading-5 text-content-secondary">{t('data_pending', { path: pending.safetyCopyPath })}</Text>
          <View className="flex-row"><Button small onPress={() => { void cancelRestore().then(load, cause => setError(localizeApiError(t, cause))); }}>{t('data_restore_cancel')}</Button></View>
        </View>
      ) : null}
      {last ? (
        <Text className="px-1 text-[11px] leading-4 text-content-dim" selectable>
          {t('data_last_restore', { time: absoluteTime(last.restoredAt), path: last.safetyCopyPath })}
          {last.worktrees.recreated || last.worktrees.missing ? ` ${t('data_last_restore_worktrees', { recreated: last.worktrees.recreated, missing: last.worktrees.missing })}` : ''}
        </Text>
      ) : null}
      <LocalNote>{t('data_local')}</LocalNote>
      {dialog === 'backup' && info ? <BackupDialog info={info} onClose={() => setDialog(null)} /> : null}
      {dialog === 'restore' && info ? <RestoreDialog info={info} onClose={() => { setDialog(null); void load(); }} /> : null}
    </View>
  );
}

function Notes({ lines }: { lines: string[] }) {
  return <View className="mb-3 gap-1.5">{lines.map(line => <Text key={line} className="text-xs leading-5 text-content-secondary">{line}</Text>)}</View>;
}

function BackupDialog({ info, onClose }: { info: BackupInfo; onClose: () => void }) {
  const { t } = useT();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedBackup | null>(null);
  const submit = async () => {
    if ([...password].length < info.minPasswordLength) return setError(t('backup_password_too_short'));
    if (password !== confirm) return setError(t('backup_password_mismatch'));
    setBusy(true); setError(null);
    try {
      const result = await createBackup(password, confirm);
      setPassword(''); setConfirm(''); setCreated(result); saveBackup(result);
    } catch (cause) { setError(localizeApiError(t, cause)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={t('data_backup_title')} onClose={onClose}>
      {created ? (
        <View>
          <Notes lines={[t('data_backup_ready', { name: created.name, size: formatBytes(created.size) }), t('data_backup_retry_hint'), t('data_file_warning')]} />
          <View className="flex-row justify-end gap-2">
            <Button onPress={() => saveBackup(created)}>{t('data_backup_save_again')}</Button>
            <Button variant="primary" onPress={onClose}>{t('data_done')}</Button>
          </View>
        </View>
      ) : (
        <View>
          <Notes lines={[t('data_includes'), t('data_excludes')]} />
          <TextField label={t('data_password')} value={password} onChangeText={setPassword} password disabled={busy} hint={t('data_password_hint', { n: info.minPasswordLength })} />
          <TextField label={t('data_password_confirm')} value={confirm} onChangeText={setConfirm} password disabled={busy} />
          <Text className="mb-3 text-xs leading-5 text-danger">{t('data_password_warning')}</Text>
          {error ? <View className="mb-3"><ErrorNotice message={error} /></View> : null}
          <View className="flex-row items-center justify-end gap-2">
            {busy ? <Text className="mr-auto text-xs text-content-tertiary">{t('data_backup_working')}</Text> : null}
            <Button onPress={onClose} disabled={busy}>{t('common.cancel')}</Button>
            <Button variant="primary" disabled={busy || !password || !confirm} onPress={() => void submit()}>{t('data_backup_submit')}</Button>
          </View>
        </View>
      )}
    </Modal>
  );
}

function RestoreDialog({ info, onClose }: { info: BackupInfo; onClose: () => void }) {
  const { t } = useT();
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staged, setStaged] = useState<StagedRestore | null>(null);
  const submit = async () => {
    if (!file) return;
    setBusy(true); setError(null);
    try { const result = await restoreBackup(file, password); setPassword(''); setStaged(result); }
    catch (cause) { setError(localizeApiError(t, cause)); }
    finally { setBusy(false); }
  };
  if (staged) return (
    <Modal title={t('data_restore_title')} onClose={onClose}>
      <Notes lines={[t(staged.restart === 'relaunching' ? 'data_restore_relaunching' : 'data_restore_restart'), t('data_pending', { path: staged.safetyCopyPath })]} />
      {staged.restart === 'restart_required' ? <View className="flex-row justify-end"><Button variant="primary" onPress={onClose}>{t('data_done')}</Button></View> : null}
    </Modal>
  );
  return (
    <Modal title={t('data_restore_title')} onClose={busy ? () => {} : onClose}>
      <Notes lines={[t('data_restore_replace'), t('data_restore_safety', { path: info.backupsDir }), t('data_restore_worktrees'), t('data_restore_needs_idle')]} />
      <View className="mb-3 flex-row items-center gap-2">
        <Button small disabled={busy} onPress={() => { void pickBackupFile(info.extension).then(picked => { if (picked) { setFile(picked); setError(null); } }); }}>
          {t(file ? 'data_restore_change' : 'data_restore_choose')}
        </Button>
        {file ? <Text className="flex-1 text-xs text-content-secondary" numberOfLines={1}>{`${file.name} · ${formatBytes(file.size)}`}</Text> : null}
      </View>
      <TextField label={t('data_password')} value={password} onChangeText={setPassword} password disabled={busy} />
      {error ? <View className="mb-3"><ErrorNotice message={error} /></View> : null}
      <View className="flex-row items-center justify-end gap-2">
        {busy ? <Text className="mr-auto text-xs text-content-tertiary">{t('data_restore_working')}</Text> : null}
        <Button onPress={onClose} disabled={busy}>{t('common.cancel')}</Button>
        <Button variant="danger" disabled={busy || !file || !password} onPress={() => void submit()}>{t('data_restore_submit')}</Button>
      </View>
    </Modal>
  );
}
