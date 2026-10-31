// Skill detail, after the original's resources/skills/[id] (web-beautified entry module 1572): the
// skill's files with SKILL.md opened first, markdown rendered and other files shown as code; admins
// can update the skill (re-upload its folder on the import page) or delete it. The local server
// keeps no version history, so the original's version menu has nothing to list.
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { PageShell } from '../../../components/PageShell';
import { Button, ConfirmDialog, LoadingRow } from '../../../components/ui';
import { Icon } from '../../../components/icons';
import { SpecMarkdown } from '../../../components/todo/SpecMarkdown';
import { api } from '../../../lib/api';
import { localizeApiError } from '../../../lib/apiErrors';
import { toast } from '../../../lib/toast';
import { useStore } from '../../../lib/store';
import { fetchSkill, loadSkills, teamsStore, type SkillFile, type SkillRow } from '../../../lib/stores';
import { useT } from '../../../lib/i18n';
import { isSkillMd } from '../../../lib/resources';

const isMarkdown = (name: string) => /\.(md|markdown|mdx)$/i.test(name);

export default function SkillDetailPage() {
  const { t } = useT();
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const [skill, setSkill] = useState<SkillRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [openFile, setOpenFile] = useState('');
  const [contents, setContents] = useState<Record<string, string | null>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!teamId || !id) return;
    setLoading(true);
    const row = await fetchSkill(teamId, id);
    setMissing(!row);
    if (row) {
      setSkill(row);
      setContents({});
      setOpenFile(current => (current && row.files.some(file => file.name === current) ? current : (row.files.find(file => isSkillMd(file.name)) ?? row.files[0])?.name ?? ''));
    } else setSkill(null);
    setLoading(false);
  }, [teamId, id]);
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  // File text comes with the skill; a file stored without it is fetched on its own.
  useEffect(() => {
    if (!teamId || !id || !skill || !openFile || openFile in contents) return;
    const file = skill.files.find(row => row.name === openFile);
    if (typeof file?.content === 'string') { setContents(current => ({ ...current, [openFile]: file.content! })); return; }
    void api<SkillFile>(`/api/teams/${encodeURIComponent(teamId)}/skills/${encodeURIComponent(id)}/file?fileName=${encodeURIComponent(openFile)}`)
      .then(row => setContents(current => ({ ...current, [openFile]: typeof row.content === 'string' ? row.content : null })))
      .catch(() => setContents(current => ({ ...current, [openFile]: null })));
  }, [teamId, id, skill, openFile, contents]);

  const remove = async () => {
    if (!teamId || !skill) return;
    setBusy(true);
    try {
      await api(`/api/teams/${encodeURIComponent(teamId)}/skills/${encodeURIComponent(skill.id)}`, { method: 'DELETE' });
      await loadSkills(teamId);
      toast.success(t('skill.deleted'));
      setConfirmDelete(false);
      if (router.canGoBack()) router.back();
      else router.replace('/resources/skills');
    } catch (cause) {
      toast.error(localizeApiError(t, cause));
    } finally {
      setBusy(false);
    }
  };

  const title = skill?.name ?? name ?? t('skill.label');
  const content = openFile ? contents[openFile] : undefined;

  return (
    <PageShell title={title} subtitle={skill?.description || undefined}>
      {skill ? (
        <View className="mt-3 flex flex-row justify-end gap-2">
          <Button small onPress={() => router.push({ pathname: '/resources/skills/import', params: { skillId: skill.id, name: skill.name } })}>
            {t('update_skill.title')}
          </Button>
          <Button small variant="danger" onPress={() => setConfirmDelete(true)}>{t('common.delete')}</Button>
        </View>
      ) : null}

      {loading && !skill ? <LoadingRow label={t('loading')} /> : null}
      {missing ? <Text className="mt-4 text-sm text-danger">{t('common.failed')}</Text> : null}

      {skill ? (
        <View className="mt-3 flex flex-row flex-wrap gap-3">
          <View className="w-full rounded-xl border border-line bg-surface-elevated p-2 md:w-56">
            {skill.files.map(file => (
              <Pressable
                key={file.name}
                accessibilityRole="button"
                onPress={() => setOpenFile(file.name)}
                className={`flex flex-row items-center gap-2 rounded-md px-2 py-1.5 ${openFile === file.name ? 'bg-surface-secondary' : 'hover:bg-surface-hover'}`}
              >
                <Icon name="layers" size={12} />
                <Text className="flex-1 font-mono text-xs text-content-secondary" numberOfLines={1}>{file.name}</Text>
              </Pressable>
            ))}
          </View>
          <View className="min-w-0 flex-1 rounded-xl border border-line bg-surface p-4">
            {openFile ? (
              <>
                <Text className="mb-3 text-xs font-medium text-content-tertiary" numberOfLines={1}>{openFile}</Text>
                {content === undefined ? (
                  <LoadingRow label={t('loading')} />
                ) : content === null ? (
                  <Text className="text-sm text-content-tertiary">{t('skill.file_error')}</Text>
                ) : isMarkdown(openFile) ? (
                  <SpecMarkdown content={content} />
                ) : (
                  <ScrollView horizontal>
                    <Text className="font-mono text-xs leading-5 text-content-secondary" selectable>{content}</Text>
                  </ScrollView>
                )}
              </>
            ) : (
              <Text className="text-sm text-content-tertiary">{t('skill.not_found')}</Text>
            )}
          </View>
        </View>
      ) : null}

      {confirmDelete && skill ? (
        <ConfirmDialog
          title={t('skill.delete_confirm', { name: skill.name })}
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </PageShell>
  );
}
