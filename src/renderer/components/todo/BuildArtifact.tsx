// The todo's artifact panel, after the original's BuildArtifact (entry module 1613) with the
// ArtifactSwitcher, DocVersionSwitcher and ArtifactPanelToggle of module 1441: a header bar that
// picks plan or changes and the version (newest first, "vA → vB" while comparing; comparing
// plans goes through the changes diff with `against`), then the plan as Markdown, the changes
// diff, a skeleton, or "document not found". Each version with a restore point (module 1441
// entry:175165, `restoreMessageId`) offers "Return to the … stage, keeping … v{n}"; the newest has
// none until the conversation moves on, and versions are not restorable while a turn runs.
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useChangesDiff, type DocVersion, type DocumentDoc } from '../../lib/builds';
import { useT, type TKey } from '../../lib/i18n';
import { relativeTime } from '../../lib/relTime';
import { anchorBelow, openActionMenu } from '../ContextMenu';
import { PanelIcon } from '../SplitPane';
import { CenteredState } from '../project/CenteredState';
import { Icon } from '../icons';
import { ChangesBody } from './ChangesDiff';
import { SpecMarkdown } from './SpecMarkdown';

export type ArtifactKind = 'plan' | 'changes';
const COLUMN = { width: '100%' as const, maxWidth: 768, alignSelf: 'center' as const };

export function ArtifactSwitcher({ kind, hasPlan, hasChanges, onChange }: {
  kind: ArtifactKind; hasPlan: boolean; hasChanges: boolean; onChange: (kind: ArtifactKind) => void;
}) {
  const { t } = useT();
  const kinds: ArtifactKind[] = [...(hasPlan ? ['plan' as const] : []), ...(hasChanges ? ['changes' as const] : [])];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('build.layout_doc')}
      onPress={event => openActionMenu({
        ...anchorBelow(event),
        title: t('build.layout_doc'),
        items: kinds.map(value => ({ label: t(`document.${value}` as TKey), selected: value === kind, onPress: () => onChange(value) })),
      })}
      className="h-7 flex-row items-center gap-0.5 rounded px-1 hover:bg-surface-hover"
    >
      <Icon name={kind === 'plan' ? 'document' : 'changes'} size={12} strokeWidth={2} className="mr-1 text-content-tertiary" />
      <Text className="text-xs text-content-secondary">{t(`document.${kind}` as TKey)}</Text>
      <Icon name="chevronDown" size={11} className="text-content-dim" />
    </Pressable>
  );
}

export function DocVersionSwitcher({ kind, versions, loading, currentId, onSelect, compareFromId, onCompare, restore }: {
  kind: ArtifactKind; versions: DocVersion[]; loading: boolean; currentId: string | null;
  onSelect: (id: string) => void; compareFromId: string | null; onCompare: (id: string | null) => void;
  restore?: { enabled: boolean; onRestore: (version: DocVersion) => void };
}) {
  const { t, locale } = useT();
  const current = versions.find(row => row.id === currentId);
  const from = compareFromId ? versions.find(row => row.id === compareFromId) : undefined;
  const label = current
    ? from ? `v${Math.min(from.version, current.version)} → v${Math.max(from.version, current.version)}` : `v${current.version}`
    : null;
  const itemOf = (row: DocVersion) => ({
    label: `v${row.version} · ${relativeTime(row.createdAt, locale)}`,
    hint: row.changesSummary ? `+${row.changesSummary.additions} −${row.changesSummary.deletions}` : undefined,
  });
  const openCompare = (at: { x: number; y: number }) => {
    const index = versions.findIndex(row => row.id === currentId);
    const previous = index >= 0 ? versions[index + 1] : undefined;
    const rest = versions.filter(row => row.id !== currentId && row !== previous);
    openActionMenu({
      ...at,
      width: 280,
      title: t('document.compare_with'),
      items: [...(previous ? [previous] : []), ...rest].map(row => ({
        ...itemOf(row),
        hint: row === previous ? t('document.compare_previous') : itemOf(row).hint,
        selected: row.id === compareFromId,
        disabled: kind === 'changes' && !row.headSha,
        onPress: () => onCompare(row.id),
      })),
    });
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('document.versions')}
      hitSlop={6}
      onPress={event => {
        const at = anchorBelow(event);
        openActionMenu({
          ...at,
          width: 280,
          title: t('document.versions'),
          items: [
            ...versions.map(row => ({ ...itemOf(row), selected: row.id === currentId, onPress: () => { if (row.id !== currentId) onSelect(row.id); } })),
            ...(versions.length >= 2 ? [
              { label: t('document.compare_with'), hint: from ? `v${from.version}` : undefined, section: 'compare', onPress: () => setTimeout(() => openCompare(at), 0) },
              ...(from ? [{ label: t('document.compare_off'), section: 'compare', onPress: () => onCompare(null) }] : []),
            ] : []),
            ...(restore?.enabled ? versions.filter(row => row.restoreMessageId).map(row => ({ label: t(`chat.restore_${kind}_version` as TKey, { version: row.version }), section: 'restore', onPress: () => restore.onRestore(row) })) : []),
          ],
        });
      }}
      className="h-6 flex-row items-center gap-0.5 rounded px-1 hover:bg-surface-hover"
    >
      {label ? <Text className="text-xs text-content-secondary">{label}</Text>
        : loading ? <View className="h-3 w-3.5 animate-pulse rounded bg-surface-tertiary" />
        : <Text className="text-xs text-content-secondary">—</Text>}
      <Icon name="chevronDown" size={11} className="text-content-dim" />
    </Pressable>
  );
}

export function ArtifactPanelToggle({ open, onToggle, side = 'right' }: { open: boolean; onToggle: () => void; side?: 'right' | 'bottom' }) {
  const { t } = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: open }}
      accessibilityLabel={t('build.layout_doc')}
      onPress={onToggle}
      className={`h-7 w-7 items-center justify-center rounded-md hover:bg-surface-hover ${open ? 'bg-surface-secondary' : ''}`}
    >
      <PanelIcon open={open} side={side} />
    </Pressable>
  );
}

export function BuildArtifact({ doc, loading, notFound, diff, projectId, gitRef, renderHeader, emptyAction }: {
  doc: DocumentDoc | null; loading: boolean; notFound: boolean;
  diff: { kind: ArtifactKind; docId: string; againstId: string | null } | null;
  projectId?: string; gitRef?: string; renderHeader: (children?: ReactNode) => ReactNode; emptyAction?: ReactNode;
}) {
  const { t } = useT();
  const changes = useChangesDiff(diff?.docId ?? null, diff?.againstId ?? null);
  if (diff) {
    return (
      <View className="flex-1">
        <ChangesBody state={changes} renderHeader={renderHeader} projectId={diff.kind === 'changes' ? projectId : undefined} gitRef={diff.kind === 'changes' ? gitRef : undefined} emptyAction={emptyAction} />
      </View>
    );
  }
  if (loading) {
    return (
      <View className="flex-1">
        {renderHeader()}
        <View className="gap-3 p-4" style={COLUMN}>
          {['h-4 w-1/3', 'h-3 w-full', 'h-3 w-11/12', 'h-3 w-5/6'].map(size => <View key={size} className={`animate-pulse rounded bg-surface-tertiary ${size}`} />)}
        </View>
      </View>
    );
  }
  if (notFound || !doc) {
    return (
      <View className="flex-1">
        {renderHeader()}
        <CenteredState icon="document" title={t('document.not_found')} action={emptyAction} />
      </View>
    );
  }
  return (
    <View className="flex-1">
      {renderHeader()}
      <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 24 }}>
        <View style={COLUMN}><SpecMarkdown content={doc.content} /></View>
      </ScrollView>
    </View>
  );
}
