// Project settings (original route 1513 with ProjectInfoSettings 1514 and ProjectTagsManager 1516):
// "Settings" with Info / Tags tabs. Info edits name and description inline (pencil → field →
// cancel/save), shows the repository (the linked local repository with a badge, the original's
// "Connect repository" when none — locally the folder/path binding) and the base branch picker
// fed by /branches (module 1514 rows `project.repo` / `project.branch`), the copyable ID and when
// it was added, and an admin's danger zone. The hosted repo tab (credentials, sync) is left out.
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PageShell } from '../../../components/PageShell';
import { Button, ConfirmDialog, LoadingRow, Modal, Select, Tabs, useTabParam } from '../../../components/ui';
import type { ProjectBranchesResponse } from '../../../lib/repository';
import { Icon } from '../../../components/icons';
import { ProjectAvatar } from '../../../components/ProjectAvatar';
import { CenteredState } from '../../../components/project/CenteredState';
import { ProjectTagsManager } from '../../../components/project/ProjectTagsManager';
import { RepositoryBinding } from '../../../components/project/RepositoryBinding';
import { api } from '../../../lib/api';
import { localizeApiError } from '../../../lib/apiErrors';
import { bcp47, useT } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { loadProjects, membersStore, projectsStore, sessionStore, teamsStore, type Project } from '../../../lib/stores';
import { toast } from '../../../lib/toast';
import { copyText, isMissing, pickIconDataUrl } from '../../../lib/todos';

const TABS = ['info', 'tags'] as const;

export default function ProjectSettingsPage() {
  const { t } = useT();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const projects = useStore(projectsStore);
  const members = useStore(membersStore);
  const { session } = useStore(sessionStore);
  const [tab, setTab] = useTabParam(TABS);
  const [fetched, setFetched] = useState<Project | null>(null);
  const [loadError, setLoadError] = useState<{ missing: boolean; message: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const tRef = useRef(t);
  tRef.current = t;

  const load = useCallback(() => {
    if (!id) return;
    setLoadError(null);
    api<Project>(`/api/projects/${encodeURIComponent(id)}`).then(setFetched).catch((error: unknown) => {
      setLoadError({ missing: isMissing(error), message: localizeApiError(tRef.current, error) });
    });
  }, [id]);
  useEffect(load, [load]);

  // The store copy follows live project events; the fetched copy covers a cold start.
  const project = projects.find(row => row.id === id) ?? fetched;
  const isAdmin = members.find(member => member.actorId === session?.esUserId)?.role !== 'member';

  const onUpdated = (updated: Project) => {
    setFetched(updated);
    projectsStore.set(rows => rows.map(row => (row.id === updated.id ? { ...row, ...updated } : row)));
  };

  const remove = async () => {
    if (!project) return;
    setConfirmDelete(false);
    setDeleting(true);
    try {
      await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: 'DELETE' });
      if (teamId) await loadProjects(teamId);
      router.replace('/');
    } catch (error) {
      toast.error(localizeApiError(t, error));
      setDeleting(false);
    }
  };

  if (!project) {
    return (
      <PageShell title={t('project.settings')}>
        {loadError ? (
          <CenteredState
            icon="alertTriangle"
            title={loadError.missing ? t('branch_sync.project_not_found') : t('common.failed')}
            body={loadError.missing ? undefined : loadError.message}
            action={loadError.missing ? undefined : <Button small onPress={load}>{t('common.retry')}</Button>}
          />
        ) : <LoadingRow label={t('loading')} />}
      </PageShell>
    );
  }

  return (
    <PageShell title={t('project.settings')}>
      <View className="mt-4">
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'info', label: t('project.info') }, { key: 'tags', label: t('tags.title') }]} />
      </View>
      {tab === 'tags' ? (
        <ProjectTagsManager projectId={project.id} />
      ) : (
        <View className="gap-4">
          <ProjectInfo project={project} isAdmin={isAdmin} onUpdated={onUpdated} />
          {isAdmin ? (
            <View className="gap-1.5 pt-2">
              <Text className="text-[11px] font-semibold tracking-wide text-content-tertiary">{t('project.danger_zone')}</Text>
              <View className="gap-2 rounded-xl border border-line bg-surface-secondary px-4 py-3">
                <Text className="text-sm font-medium text-content">{t('project.delete_project')}</Text>
                <Text className="text-xs leading-4 text-content-secondary">{t('project.delete_project_hint')}</Text>
                <View className="self-start">
                  <Button small variant="danger" disabled={deleting} onPress={() => setConfirmDelete(true)}>{deleting ? '…' : t('common.delete')}</Button>
                </View>
              </View>
            </View>
          ) : null}
        </View>
      )}

      {confirmDelete ? (
        <ConfirmDialog
          title={t('projects.delete_confirm', { name: project.name })}
          message={t('project.delete_project_hint')}
          danger
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          onConfirm={() => void remove()}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </PageShell>
  );
}

function InfoRow({ label, divided = true, children }: { label: string; divided?: boolean; children: ReactNode }) {
  return (
    <View className={`flex flex-row items-center justify-between gap-3 bg-surface-secondary px-4 py-3 ${divided ? 'border-b border-line' : ''}`}>
      <Text className="shrink-0 text-xs font-medium text-content-secondary">{label}</Text>
      {children}
    </View>
  );
}

// Repo + base branch rows. Unlinked: the binding form in place (desktop folder picker or a typed
// absolute path). Linked: the repository path with a local badge, "Browse files", an admin's
// "Change repository", and the base branch chosen from the repository's real branches.
function RepositoryRows({ project, isAdmin, saving, onUpdated, onSave }: {
  project: Project; isAdmin: boolean; saving: boolean; onUpdated: (project: Project) => void; onSave: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useT();
  const router = useRouter();
  const [changing, setChanging] = useState(false);
  const [branches, setBranches] = useState<ProjectBranchesResponse | null>(null);
  useEffect(() => {
    if (!project.localPath) return;
    let gone = false;
    setBranches(null);
    api<ProjectBranchesResponse>(`/api/projects/${encodeURIComponent(project.id)}/branches`).then(value => { if (!gone) setBranches(value); }).catch(() => {});
    return () => { gone = true; };
  }, [project.id, project.localPath]);
  if (!project.localPath) {
    return (
      <InfoRow label={t('project.repo')}>
        <View className="min-w-0 flex-1 items-end gap-1.5">
          <Text className="text-xs text-content-dim">{t('project.not_connected')}</Text>
          {isAdmin ? <RepositoryBinding project={project} onUpdated={onUpdated} editable /> : <Text className="text-[10px] text-content-dim">{t('project.connect_banner_admin_only')}</Text>}
        </View>
      </InfoRow>
    );
  }
  const names = branches?.branches ?? [project.defaultBranch ?? ''];
  const missing = branches !== null && !!project.defaultBranch && !branches.branches.includes(project.defaultBranch);
  return (
    <>
      <InfoRow label={t('project.repo')}>
        <View className="min-w-0 shrink items-end gap-1.5">
          <View className="flex min-w-0 shrink flex-row items-center gap-1.5">
            <Text selectable className="shrink font-mono text-xs text-content" numberOfLines={1} ellipsizeMode="head">{project.localPath}</Text>
            <View className="rounded-full bg-surface-tertiary px-1.5 py-px"><Text className="text-[10px] text-content-dim">{t('repo_local_badge')}</Text></View>
          </View>
          <View className="flex flex-row gap-2">
            <Button small onPress={() => router.push(`/project/${project.id}/files`)}>{t('document.diff_too_large_browse')}</Button>
            {isAdmin ? <Button small onPress={() => setChanging(true)}>{t('repository_change')}</Button> : null}
          </View>
        </View>
      </InfoRow>
      <InfoRow label={t('project.branch')}>
        {isAdmin ? (
          <View className="min-w-0 flex-1 items-end gap-1" style={{ maxWidth: 260 }}>
            <View className="w-full">
              <Select
                value={project.defaultBranch ?? ''}
                disabled={saving}
                options={names.filter(Boolean).map(name => ({ value: name, label: name, hint: name === branches?.defaultBranch ? t('project.branch_default_tag') : undefined }))}
                onChange={value => { if (value && value !== project.defaultBranch) onSave({ defaultBranch: value }); }}
              />
            </View>
            {missing ? <Text className="text-[10px] text-amber-500">{t('project.branch_missing')}</Text> : null}
          </View>
        ) : <Text className="text-sm font-medium text-content">{project.defaultBranch}</Text>}
      </InfoRow>
      {changing ? (
        <Modal title={t('repository_change')} onClose={() => setChanging(false)}>
          <RepositoryBinding project={project} onUpdated={updated => { setChanging(false); onUpdated(updated); }} editable />
        </Modal>
      ) : null}
    </>
  );
}

function PencilButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="h-7 w-7 items-center justify-center rounded-md text-content-secondary hover:bg-surface-hover">
      <Icon name="pencil" size={12} />
    </Pressable>
  );
}

function ProjectInfo({ project, isAdmin, onUpdated }: { project: Project; isAdmin: boolean; onUpdated: (project: Project) => void }) {
  const { t, locale } = useT();
  const [field, setField] = useState<'name' | 'description' | null>(null);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  const save = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      onUpdated(await api<Project>(`/api/projects/${encodeURIComponent(project.id)}`, { method: 'PATCH', body: patch }));
      setField(null);
    } catch (error) {
      toast.error(localizeApiError(t, error));
    } finally {
      setSaving(false);
    }
  };

  const copyId = async () => {
    if (await copyText(project.id)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <View className="overflow-hidden rounded-xl border border-line">
      <View className="flex flex-row items-center gap-3 border-b border-line bg-surface-secondary px-4 py-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.change')}
          disabled={!isAdmin || saving}
          onPress={() => { void pickIconDataUrl().then(url => { if (url) void save({ iconUrl: url }); }); }}
          className={isAdmin ? 'hover:opacity-80' : ''}
        >
          <ProjectAvatar name={project.name} iconUrl={project.iconUrl} size={40} rounded={8} />
        </Pressable>
        {isAdmin && project.iconUrl ? <Button small variant="ghost" disabled={saving} onPress={() => void save({ iconUrl: null })}>{t('common.remove')}</Button> : null}
      </View>
      <InfoRow label={t('project.name')}>
        {field === 'name' ? (
          <View className="flex min-w-0 flex-1 flex-row items-center gap-2">
            <TextInput
              value={name}
              onChangeText={setName}
              autoFocus
              onSubmitEditing={() => { if (name.trim()) void save({ name: name.trim() }); }}
              className="h-9 min-w-0 flex-1 rounded-md border border-line bg-surface-inset px-3 text-sm text-content"
            />
            <Button small onPress={() => { setName(project.name); setField(null); }}>{t('common.cancel')}</Button>
            <Button small variant="primary" disabled={saving || !name.trim()} onPress={() => void save({ name: name.trim() })}>{t('common.save')}</Button>
          </View>
        ) : (
          <View className="flex shrink flex-row items-center gap-1.5">
            <Text className="shrink text-sm font-medium text-content" numberOfLines={1}>{project.name}</Text>
            {isAdmin ? <PencilButton label={t('common.edit')} onPress={() => { setName(project.name); setField('name'); }} /> : null}
          </View>
        )}
      </InfoRow>
      <RepositoryRows project={project} isAdmin={isAdmin} saving={saving} onUpdated={onUpdated} onSave={patch => void save(patch)} />
      <InfoRow label={t('project.description')}>
        {field === 'description' ? (
          <View className="flex-1 gap-2">
            <TextInput
              value={description}
              onChangeText={setDescription}
              autoFocus
              multiline
              placeholder={t('project.description_placeholder')}
              placeholderTextColor="rgb(var(--text-dim) / 1)"
              className="rounded-md border border-line bg-surface-inset px-3 py-2 text-sm leading-5 text-content"
              style={{ minHeight: 60, textAlignVertical: 'top' }}
            />
            <View className="flex flex-row justify-end gap-2">
              <Button small onPress={() => setField(null)}>{t('common.cancel')}</Button>
              <Button small variant="primary" disabled={saving} onPress={() => void save({ description: description.trim() || null })}>{t('common.save')}</Button>
            </View>
          </View>
        ) : (
          <View className="flex shrink flex-row items-start gap-1.5">
            <Text className={`shrink text-sm ${project.description ? 'font-medium text-content' : 'text-content-dim'}`}>
              {project.description || t('project.no_description')}
            </Text>
            {isAdmin ? <PencilButton label={t('common.edit')} onPress={() => { setDescription(project.description ?? ''); setField('description'); }} /> : null}
          </View>
        )}
      </InfoRow>
      <InfoRow label={t('project.id')}>
        <View className="flex min-w-0 shrink flex-row items-center gap-1.5">
          <Text className="shrink font-mono text-xs text-content-tertiary" numberOfLines={1} selectable>{project.id}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(copied ? 'account.copied' : 'account.copy')}
            onPress={() => void copyId()}
            className={`h-7 w-7 items-center justify-center rounded-md hover:bg-surface-hover ${copied ? 'text-green-500' : 'text-content-secondary'}`}
          >
            <Icon name={copied ? 'check' : 'copy'} size={12} />
          </Pressable>
        </View>
      </InfoRow>
      <InfoRow label={t('project.created_at')} divided={false}>
        <Text className="text-xs text-content-tertiary">
          {new Date(project.createdAt).toLocaleString(bcp47(locale), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </Text>
      </InfoRow>
    </View>
  );
}
