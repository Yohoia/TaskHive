// New / update skill, after the original's web import page (web-beautified entry module 1581) and
// its batch tab (1583 SkillBatchImport): upload one skill folder (also how an existing skill is
// updated, ?skillId=), or import many at once from the agent CLIs' skill folders (desktop bridge)
// or a picked parent folder. Skills that already exist by name are marked and overwritten in
// place. GitHub import needs the original's cloud fetcher, so that tab states it is unavailable.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { PageShell } from '../../../components/PageShell';
import { Badge, Button, Card, Checkbox, ErrorText, LoadingRow, Tabs, TextField } from '../../../components/ui';
import { Icon } from '../../../components/icons';
import { desktopBridge } from '../../../lib/bridge';
import { localizeApiError } from '../../../lib/apiErrors';
import { useStore } from '../../../lib/store';
import { fetchSkill, loadSkills, skillsStore, teamsStore, type SkillRow } from '../../../lib/stores';
import { useT, type Translate } from '../../../lib/i18n';
import {
  MAX_SKILL_UPLOAD_BYTES, SKILL_SCAN_ROOTS, groupSkillFolders, isSkillMd, pickFolder, skillFilesFromBytes, skillFilesFromPicked,
  skillNameKey, uploadSkill, type PickedFile, type SkillUploadFile,
} from '../../../lib/resources';
import { parseSkillFrontmatter } from '../../../../../packages/types/src/skill-frontmatter';
import type { DesktopSkillRoot } from '../../../../../packages/types/src/desktop';

type Tab = 'folder' | 'batch' | 'github';
const totalBytes = (files: PickedFile[]) => files.reduce((sum, item) => sum + item.file.size, 0);
const uploadError = (t: Translate, cause: unknown) => localizeApiError(t, cause, t('new_skill.error_import'));

export default function ImportSkillsPage() {
  const { t } = useT();
  const { skillId, name } = useLocalSearchParams<{ skillId?: string; name?: string }>();
  const { teamId } = useStore(teamsStore);
  const [tab, setTab] = useState<Tab>('folder');
  const [skill, setSkill] = useState<SkillRow | null>(null);

  useEffect(() => {
    if (!skillId || !teamId) { setSkill(null); return; }
    void fetchSkill(teamId, skillId).then(setSkill);
  }, [skillId, teamId]);

  const tabs: { key: Tab; label: string }[] = [
    { key: 'folder', label: t('new_skill.tab_folder') },
    ...(skillId ? [] : [{ key: 'batch' as Tab, label: t('new_skill.tab_batch') }]),
    { key: 'github', label: t('new_skill.tab_github') },
  ];

  return (
    <PageShell title={t(skillId ? 'update_skill.title' : 'new_skill.title')} subtitle={skillId ? skill?.name ?? name ?? '' : t('new_skill.chief_hint')}>
      <View className="mt-4">
        <Tabs value={tab} tabs={tabs} onChange={setTab} />
        {tab === 'folder' ? (
          <FolderImport teamId={teamId} skill={skill ?? (skillId ? { id: skillId, name: name ?? '' } : undefined)} />
        ) : tab === 'batch' ? (
          <BatchImport teamId={teamId} />
        ) : (
          <Card>
            <Text className="text-sm leading-6 text-content-tertiary">{t('skills_github_local')}</Text>
          </Card>
        )}
      </View>
    </PageShell>
  );
}

function FolderPick({ picked, title, hint, onPress }: { picked: boolean; title: string; hint: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className={`items-center gap-1 rounded-lg border border-dashed px-4 py-6 hover:bg-surface-hover ${picked ? 'border-accent/50 bg-accent/5' : 'border-line-strong'}`}
    >
      <Icon name="folder" size={18} />
      <Text className={`text-sm ${picked ? 'font-mono text-content' : 'text-content-secondary'}`} numberOfLines={1}>{title}</Text>
      <Text className="text-xs text-content-dim">{hint}</Text>
    </Pressable>
  );
}

function FolderImport({ teamId, skill }: { teamId: string | null; skill?: { id: string; name?: string; description?: string } }) {
  const { t } = useT();
  const router = useRouter();
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [folder, setFolder] = useState('');
  const [name, setName] = useState(skill?.name ?? '');
  const [description, setDescription] = useState(skill?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!skill) return;
    setName(current => current || skill.name || '');
    setDescription(current => current || skill.description || '');
  }, [skill?.id, skill?.name, skill?.description]);

  const pick = async () => {
    const result = await pickFolder();
    if (!result) return;
    setFiles(result.files);
    setError(null);
    if (result.files.length === 0) { setFolder(''); return; }
    setFolder(result.folderName);
    if (totalBytes(result.files) > MAX_SKILL_UPLOAD_BYTES) { setError(t('new_skill.error_too_large')); return; }
    const skillMd = result.files.find(item => isSkillMd(item.path));
    if (!skillMd) { setError(t('new_skill.error_no_skill_md')); return; }
    const front = parseSkillFrontmatter(await skillMd.file.text());
    if (front.name) setName(front.name);
    if (front.description) setDescription(front.description);
  };

  const submit = async () => {
    if (!teamId) return setError(t('new_skill.error_no_team'));
    if (files.length === 0) return setError(t('new_skill.error_no_folder'));
    if (!files.some(item => isSkillMd(item.path))) return setError(t('new_skill.error_no_skill_md'));
    if (totalBytes(files) > MAX_SKILL_UPLOAD_BYTES) return setError(t('new_skill.error_too_large'));
    if (!name.trim()) return setError(t('new_skill.error_no_name'));
    setBusy(true);
    setError(null);
    try {
      const saved = await uploadSkill({ teamId, skillId: skill?.id, name: name.trim(), description: description.trim(), files: await skillFilesFromPicked(files) });
      await loadSkills(teamId);
      router.replace({ pathname: '/resources/skills/[id]', params: { id: saved.id, name: saved.name } });
    } catch (cause) {
      setError(uploadError(t, cause));
      setBusy(false);
    }
  };

  const hasSkillMd = files.some(item => isSkillMd(item.path));
  const tooLarge = totalBytes(files) > MAX_SKILL_UPLOAD_BYTES;

  return (
    <View className="gap-4">
      <View className="gap-1.5">
        <Text className="text-xs font-medium text-content-secondary">{t('new_skill.folder_label')}</Text>
        <FolderPick
          picked={!!folder}
          title={folder ? `${folder}/` : t('new_skill.folder_click')}
          hint={folder ? `${files.length} ${t('new_skill.files_unit')}` : t('new_skill.folder_hint')}
          onPress={() => void pick()}
        />
      </View>
      <View>
        <TextField label={t('new_skill.name_label')} value={name} onChangeText={setName} placeholder={t('new_skill.name_placeholder')} />
        <TextField label={t('new_skill.desc_label')} value={description} onChangeText={setDescription} placeholder={t('new_skill.desc_placeholder')} />
        <ErrorText error={error} />
      </View>
      <View className="flex flex-row">
        <Button variant="primary" disabled={busy || !hasSkillMd || tooLarge} onPress={() => void submit()}>
          {busy ? '…' : t(skill?.id ? 'update_skill.submit' : 'new_skill.create')}
        </Button>
      </View>
    </View>
  );
}

interface Candidate {
  key: string; folder: string; name: string; description: string; fileCount: number; sizeBytes: number;
  load: () => Promise<SkillUploadFile[]>;
}
type ItemState = 'running' | 'done' | Error;

function BatchImport({ teamId }: { teamId: string | null }) {
  const { t } = useT();
  const router = useRouter();
  const bridge = desktopBridge()?.skillImport;
  const skills = useStore(skillsStore);
  const existing = useMemo(() => new Map(skills.map(skill => [skillNameKey(skill.name), skill.id])), [skills]);
  const [roots, setRoots] = useState<DesktopSkillRoot[] | null>(null);
  const [source, setSource] = useState('');
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [states, setStates] = useState<Record<string, ItemState>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => { if (teamId) void loadSkills(teamId); }, [teamId]));
  useEffect(() => {
    if (!bridge) return;
    bridge.scanDefaults().then(setRoots, () => setError(t('new_skill.batch_scan_failed')));
  }, []);

  // New candidates: the ones within the size limit that don't exist yet start selected.
  const show = (label: string, list: Candidate[]) => {
    setSource(label);
    setCandidates(list);
    setStates({});
    setError(list.length === 0 ? t('new_skill.batch_none') : null);
    setSelected(new Set(list.filter(item => item.sizeBytes <= MAX_SKILL_UPLOAD_BYTES && !existing.has(skillNameKey(item.name))).map(item => item.key)));
  };

  const fromRoot = (root: DesktopSkillRoot) => show(root.label, root.skills.map(item => ({
    key: item.dir, folder: item.folder, name: item.name, description: item.description, fileCount: item.fileCount, sizeBytes: item.sizeBytes,
    load: async () => skillFilesFromBytes(await bridge!.read(item.dir)),
  })));

  const pickOther = async () => {
    try {
      const root = await bridge!.pick();
      if (root) fromRoot(root);
    } catch {
      setError(t('new_skill.batch_scan_failed'));
    }
  };

  const pickInBrowser = async () => {
    const result = await pickFolder();
    if (!result) return;
    const groups = groupSkillFolders(result.files);
    const list = await Promise.all(groups.map(async group => {
      const skillMd = group.files.find(item => !item.path.includes('/') && isSkillMd(item.path))!;
      const front = parseSkillFrontmatter(await skillMd.file.text());
      const folder = group.folder || result.folderName;
      return {
        key: group.folder || result.folderName, folder, name: front.name || folder, description: front.description ?? '',
        fileCount: group.files.length, sizeBytes: totalBytes(group.files), load: () => skillFilesFromPicked(group.files),
      };
    }));
    show(result.folderName, list);
  };

  const run = async () => {
    if (!teamId) return setError(t('new_skill.error_no_team'));
    if (!candidates) return;
    setBusy(true);
    setError(null);
    let failed = false;
    for (const item of candidates.filter(row => selected.has(row.key))) {
      setStates(current => ({ ...current, [item.key]: 'running' }));
      try {
        const files = await item.load();
        await uploadSkill({ teamId, skillId: existing.get(skillNameKey(item.name)), name: item.name, description: item.description, files });
        setStates(current => ({ ...current, [item.key]: 'done' }));
        setSelected(current => { const next = new Set(current); next.delete(item.key); return next; });
      } catch (cause) {
        failed = true;
        setStates(current => ({ ...current, [item.key]: cause instanceof Error ? cause : new Error(String(cause)) }));
      }
    }
    await loadSkills(teamId);
    setBusy(false);
    if (!failed) router.replace('/resources/skills');
  };

  return (
    <View className="gap-4">
      {bridge ? (
        <Card>
          {roots === null ? <LoadingRow label={t('loading')} /> : roots.map(root => {
            const usable = root.exists && root.skills.length > 0;
            return (
              <Pressable
                key={root.dir}
                accessibilityRole="button"
                disabled={!usable || busy}
                onPress={() => fromRoot(root)}
                className={`-mx-2 flex flex-row items-center gap-3 rounded-md px-2 py-2.5 ${source === root.label ? 'bg-surface-hover' : usable ? 'hover:bg-surface-hover' : ''}`}
              >
                <Text className={`flex-1 font-mono text-sm ${usable ? 'text-content' : 'text-content-dim'}`} numberOfLines={1}>{root.label}</Text>
                <Text className="text-xs text-content-dim">
                  {root.exists ? t('new_skill.batch_skill_count', { count: root.skills.length }) : t('new_skill.batch_not_found')}
                </Text>
              </Pressable>
            );
          })}
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void pickOther()} className="-mx-2 rounded-md px-2 py-2.5 hover:bg-surface-hover">
            <Text className="text-sm text-accent">{t('new_skill.batch_pick_other')}</Text>
          </Pressable>
        </Card>
      ) : (
        <View className="gap-3">
          <FolderPick
            picked={!!candidates}
            title={candidates ? `${source}/` : t('new_skill.batch_drop_click')}
            hint={candidates ? t('new_skill.batch_skill_count', { count: candidates.length }) : t('new_skill.batch_drop_hint')}
            onPress={() => void pickInBrowser()}
          />
          <View className="gap-1.5">
            <Text className="text-xs font-medium text-content-secondary">{t('new_skill.batch_common_dirs')}</Text>
            <View className="flex flex-row flex-wrap gap-x-4 gap-y-1">
              {SKILL_SCAN_ROOTS.map(dir => <Text key={dir} className="font-mono text-xs text-content-tertiary" selectable>{dir}</Text>)}
            </View>
            <Text className="text-xs text-content-dim">{t('new_skill.batch_hidden_hint')}</Text>
          </View>
        </View>
      )}

      <ErrorText error={error} />

      {candidates && candidates.length > 0 ? (
        <View className="gap-2">
          <Card>
            {candidates.map(item => {
              const state = states[item.key];
              const tooLarge = item.sizeBytes > MAX_SKILL_UPLOAD_BYTES;
              const locked = tooLarge || state === 'done' || busy;
              const toggle = () => setSelected(current => {
                const next = new Set(current);
                if (next.has(item.key)) next.delete(item.key); else next.add(item.key);
                return next;
              });
              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  disabled={locked}
                  onPress={toggle}
                  className={`-mx-2 flex flex-row items-center gap-3 rounded-md px-2 py-2.5 ${locked ? '' : 'hover:bg-surface-hover'}`}
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <View className="flex flex-row items-center gap-2">
                      <Text className="text-sm text-content" numberOfLines={1}>{item.name}</Text>
                      {tooLarge ? <Badge tone="danger">{t('new_skill.batch_too_large')}</Badge>
                        : existing.has(skillNameKey(item.name)) && state !== 'done' ? <Badge>{t('new_skill.batch_existing')}</Badge> : null}
                    </View>
                    {item.description ? <Text className="text-xs text-content-tertiary" numberOfLines={1}>{item.description}</Text> : null}
                    <Text className="text-[10px] text-content-dim" numberOfLines={1}>{`${item.folder} · ${item.fileCount} ${t('new_skill.files_unit')}`}</Text>
                    {state instanceof Error ? <Text className="text-xs text-danger">{uploadError(t, state)}</Text> : null}
                  </View>
                  {state === 'running' ? <Text className="text-xs text-content-dim">{t('new_skill.batch_running')}</Text> : null}
                  {state === 'done' ? <Text className="text-xs text-green-500">{t('new_skill.batch_done')}</Text> : null}
                  <Checkbox checked={selected.has(item.key)} disabled={locked} onChange={toggle} />
                </Pressable>
              );
            })}
          </Card>
          <View className="flex flex-row">
            <Button variant="primary" disabled={busy || selected.size === 0} onPress={() => void run()}>
              {busy ? t('new_skill.batch_running') : t('new_skill.batch_import', { count: selected.size })}
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  );
}
