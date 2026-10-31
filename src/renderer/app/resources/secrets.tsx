// Secrets, after the original's secrets page (web-beautified entry module 1570) and its form
// (1571 SecretFormModal): secrets grouped by scope (team first, then each project), the agents
// with team-secret access, and an add/edit form. Names and descriptions are readable; values are
// write-only (encrypted at rest, never returned).
import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { PageShell } from '../../components/PageShell';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorText, ListRow, LoadingRow, Modal, TextField } from '../../components/ui';
import { Icon } from '../../components/icons';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { toast } from '../../lib/toast';
import { relativeTime } from '../../lib/relTime';
import { useStore } from '../../lib/store';
import {
  loadMembers, loadProjects, loadSecrets, membersStore, projectsStore, secretsStore, teamsStore,
  type AgentActor, type Project, type SecretRow,
} from '../../lib/stores';
import { useT } from '../../lib/i18n';

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
type Secret = SecretRow & { updatedAt?: number };

export default function SecretsPage() {
  const { t, locale } = useT();
  const { teamId } = useStore(teamsStore);
  const secrets = useStore(secretsStore) as Secret[];
  const projects = useStore(projectsStore);
  const members = useStore(membersStore);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState<{ secret: Secret | null; projectId: string | null } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Secret | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!teamId) return;
    await Promise.all([loadSecrets(teamId), loadProjects(teamId), loadMembers(teamId)]);
    setLoaded(true);
  }, [teamId]);
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  const groups = useMemo(() => {
    const byScope = new Map<string | null, Secret[]>();
    for (const secret of secrets) {
      const key = secret.projectId ?? null;
      byScope.set(key, [...(byScope.get(key) ?? []), secret]);
    }
    return [...byScope.entries()]
      .sort(([a], [b]) => (a === null ? -1 : b === null ? 1 : projects.findIndex(p => p.id === a) - projects.findIndex(p => p.id === b)))
      .map(([projectId, rows]) => ({ projectId, project: projects.find(project => project.id === projectId), rows }));
  }, [secrets, projects]);
  const teamNames = useMemo(() => new Set(secrets.filter(secret => !secret.projectId).map(secret => secret.name)), [secrets]);
  const withAccess = members.flatMap(member => {
    const actor = member.memberType === 'agent' ? (member.actor as AgentActor | null) : null;
    return actor?.secrets?.length ? [actor] : [];
  });

  const remove = async () => {
    if (!teamId || !confirmDelete) return;
    setBusy(true);
    try {
      await api(`/api/teams/${encodeURIComponent(teamId)}/secrets/${encodeURIComponent(confirmDelete.id)}`, { method: 'DELETE' });
      await reload();
    } catch (cause) {
      toast.error(localizeApiError(t, cause));
    } finally {
      setBusy(false);
      setConfirmDelete(null);
    }
  };

  return (
    <PageShell title={t('sidebar.secrets')}>
      <View className="mt-4 flex flex-row justify-end">
        <Button small variant="primary" onPress={() => setForm({ secret: null, projectId: null })}>{t('sidebar.add')}</Button>
      </View>
      <View className="mt-3 gap-4">
        {!loaded ? (
          <LoadingRow label={t('loading')} />
        ) : secrets.length === 0 ? (
          <>
            <EmptyState icon="key" title={t('secrets.empty')} body={t('secrets.page_hint')} />
            <View className="items-center">
              <Button variant="primary" onPress={() => setForm({ secret: null, projectId: null })}>{t('secrets.create')}</Button>
            </View>
          </>
        ) : (
          <>
            <Text className="px-1 text-xs leading-5 text-content-dim">{t('secrets.page_hint')}</Text>
            {withAccess.length > 0 ? (
              <Text className="px-1 text-xs text-content-tertiary">
                {t(withAccess.length === 1 ? 'secrets.agent_access' : 'secrets.agent_access_plural', { count: withAccess.length })}
                {' · '}{withAccess.map(agent => agent.displayName).join(', ')}
              </Text>
            ) : null}
            {groups.map(group => {
              const scopeName = group.projectId === null ? t('secrets.scope_team') : group.project?.name ?? t('secrets.scope_project');
              return (
                <View key={group.projectId ?? 'team'} className="gap-2">
                  <View className="flex flex-row items-center gap-2 px-1">
                    <Icon name={group.projectId === null ? 'person' : 'folder'} size={12} />
                    <Text className="text-xs font-medium text-content-secondary" numberOfLines={1}>{scopeName}</Text>
                    <Text className="flex-1 text-[11px] text-content-dim" numberOfLines={1}>
                      {t(group.projectId === null ? 'secrets.scope_team_caption' : 'secrets.scope_project_caption')}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('secrets.add_to_scope', { name: scopeName })}
                      onPress={() => setForm({ secret: null, projectId: group.projectId })}
                      className="rounded p-1 hover:bg-surface-hover"
                    >
                      <Icon name="plus" size={13} />
                    </Pressable>
                  </View>
                  <Card>
                    {group.rows.map(secret => (
                      <ListRow
                        key={secret.id}
                        onPress={() => setForm({ secret, projectId: secret.projectId ?? null })}
                        title={secret.name}
                        subtitle={secret.description || undefined}
                        right={
                          <View className="flex flex-row items-center gap-2">
                            {secret.projectId && teamNames.has(secret.name) ? <Badge>{t('secrets.overrides_team')}</Badge> : null}
                            <Text className="text-[11px] text-content-dim">{relativeTime(secret.updatedAt ?? secret.createdAt, locale)}</Text>
                          </View>
                        }
                      />
                    ))}
                  </Card>
                </View>
              );
            })}
          </>
        )}
        {loaded ? <Text className="px-1 text-xs leading-5 text-content-dim">{t('secrets_injection_local')}</Text> : null}
      </View>

      {form && teamId ? (
        <SecretForm
          key={form.secret?.id ?? `new:${form.projectId ?? 'team'}`}
          teamId={teamId}
          secret={form.secret}
          projects={projects}
          initialProjectId={form.projectId}
          onClose={() => setForm(null)}
          onSaved={reload}
          onDelete={form.secret ? () => { const secret = form.secret; setForm(null); setConfirmDelete(secret); } : undefined}
        />
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title={t('secrets.delete_title')}
          message={t('secrets.delete_message', { name: confirmDelete.name })}
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setConfirmDelete(null)}
        />
      ) : null}
    </PageShell>
  );
}

function SecretForm({ teamId, secret, projects, initialProjectId, onClose, onSaved, onDelete }: {
  teamId: string; secret: Secret | null; projects: Project[]; initialProjectId: string | null;
  onClose: () => void; onSaved: () => Promise<void>; onDelete?: () => void;
}) {
  const { t } = useT();
  const editing = !!secret;
  const [pickScope, setPickScope] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(secret?.projectId ?? initialProjectId);
  const [name, setName] = useState(secret?.name ?? '');
  const [description, setDescription] = useState(secret?.description ?? '');
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameOk = NAME_RE.test(name.trim());
  // Editing can always save: an emptied description is a change too.
  const canSave = !saving && (editing || (nameOk && !!value));

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      if (secret) {
        await api(`/api/teams/${encodeURIComponent(teamId)}/secrets/${encodeURIComponent(secret.id)}`, {
          method: 'PATCH', body: { description: description.trim(), ...(value ? { value } : {}) },
        });
      } else {
        await api(`/api/teams/${encodeURIComponent(teamId)}/secrets`, {
          method: 'POST', body: { name: name.trim(), description: description.trim(), value, ...(projectId ? { projectId } : {}) },
        });
      }
      await onSaved();
      onClose();
    } catch (cause) {
      setError(localizeApiError(t, cause));
    } finally {
      setSaving(false);
    }
  };

  if (pickScope) {
    return (
      <Modal title={t('secrets.scope_label')} onClose={onClose}>
        {[{ id: null as string | null, name: t('secrets.scope_team'), caption: t('secrets.scope_team_caption') }, ...projects.map(project => ({ id: project.id as string | null, name: project.name, caption: t('secrets.scope_project_caption') }))].map(option => (
          <Pressable
            key={option.id ?? 'team'}
            accessibilityRole="button"
            onPress={() => { setProjectId(option.id); setPickScope(false); }}
            className="flex flex-row items-center gap-2 border-b border-line px-1 py-2.5 hover:bg-surface-hover"
          >
            <Icon name={option.id === null ? 'person' : 'folder'} size={13} />
            <View className="flex-1">
              <Text className="text-sm text-content">{option.name}</Text>
              <Text className="text-[11px] text-content-dim">{option.caption}</Text>
            </View>
            {projectId === option.id ? <Icon name="check" size={13} /> : null}
          </Pressable>
        ))}
      </Modal>
    );
  }

  const projectScoped = projectId !== null;
  return (
    <Modal title={t(editing ? 'secrets.edit_title' : 'secrets.add_title')} onClose={onClose}>
      {projects.length > 0 || projectScoped ? (
        <View className="mb-3">
          <Pressable
            accessibilityRole="button"
            disabled={editing}
            onPress={() => setPickScope(true)}
            className={`flex flex-row items-center justify-between rounded-md border border-line bg-surface-inset px-3 py-2 ${editing ? 'opacity-60' : 'hover:border-line-strong'}`}
          >
            <Text className="text-xs text-content-secondary">{t('secrets.scope_label')}</Text>
            <View className="flex flex-row items-center gap-1">
              <Text className="text-sm text-content">{projectScoped ? projects.find(project => project.id === projectId)?.name ?? projectId : t('secrets.scope_team')}</Text>
              {editing ? null : <Icon name="chevronRight" size={12} />}
            </View>
          </Pressable>
          <Text className="mt-1 text-xs text-content-dim">
            {t(editing ? 'secrets.scope_fixed_hint' : projectScoped ? 'secrets.scope_project_hint' : 'secrets.scope_team_hint')}
          </Text>
        </View>
      ) : null}
      <TextField
        label={t('secrets.name_label')}
        value={name}
        onChangeText={next => setName(next.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))}
        mono
        placeholder="STRIPE_API_KEY"
        disabled={editing}
        hint={!editing && name.trim() && !nameOk ? t('secrets.name_invalid') : undefined}
      />
      <TextField label={t('secrets.description_label')} value={description} onChangeText={setDescription} placeholder={t('secrets.description_placeholder')} />
      <TextField
        label={t('secrets.value_label')}
        value={value}
        onChangeText={setValue}
        multiline
        mono
        placeholder={t(editing ? 'secrets.value_placeholder_edit' : 'secrets.value_placeholder')}
        hint={t('secrets.value_write_only_hint')}
      />
      <ErrorText error={error} />
      <View className="mt-2 flex flex-row items-center gap-2">
        {editing && onDelete ? <Button variant="danger" disabled={saving} onPress={onDelete}>{t('common.delete')}</Button> : null}
        <View className="flex-1" />
        <Button onPress={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={!canSave} onPress={() => void submit()}>{saving ? '…' : t(editing ? 'common.save' : 'secrets.create')}</Button>
      </View>
    </Modal>
  );
}
