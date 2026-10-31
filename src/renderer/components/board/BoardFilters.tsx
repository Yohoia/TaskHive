// The board's filter menu, after the original's useBoardFilters (entry module 1438): hide cards
// by creator (me / the chief or an agent / other members), by who holds the gate in "Needs you"
// (me / the chief / other members) and by project. Every filter starts empty (all shown); the
// trigger shows how many sections filter.
import { useMemo, useState, type ReactNode } from 'react';
import { Modal as RNModal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import {
  GATE_HOLDERS, PROGRESS_COLUMNS, TODO_CREATOR_KINDS, todoCreatorKind,
  type GateHolder, type ProgressColumns, type TodoCreatorKind,
} from '../../../../packages/core/src/progress';
import { useT, type TKey } from '../../lib/i18n';
import type { Project } from '../../lib/stores';
import { Icon, type IconName } from '../icons';
import { anchorBelow } from '../ContextMenu';
import { ProjectAvatar } from '../ProjectAvatar';

const CREATOR_ICON: Record<TodoCreatorKind, IconName> = { me: 'person', agent: 'chief', others: 'users' };
const HOLDER_ICON: Record<GateHolder, IconName> = { me: 'person', chief: 'chief', others: 'users' };

interface Option { key: string; label: string; count: number; badge?: ReactNode }

export function useBoardFilters(columns: ProgressColumns, holders: Map<string, GateHolder>, projects: Project[], meId: string | null) {
  const { t } = useT();
  const [creators, setCreators] = useState<Set<string>>(() => new Set());
  const [holderSet, setHolderSet] = useState<Set<string>>(() => new Set());
  const [projectSet, setProjectSet] = useState<Set<string>>(() => new Set());

  const shown = useMemo<ProgressColumns>(() => {
    if (creators.size === 0 && holderSet.size === 0 && projectSet.size === 0) return columns;
    const base = (todo: ProgressColumns['backlog'][number]) => !projectSet.has(todo.projectId) && !creators.has(todoCreatorKind(todo, meId));
    return Object.fromEntries(PROGRESS_COLUMNS.map(column => [
      column,
      columns[column].filter(todo => base(todo) && (column !== 'review' || !holderSet.has(holders.get(todo.id) ?? 'me'))),
    ])) as ProgressColumns;
  }, [columns, holders, creators, holderSet, projectSet, meId]);

  const options = useMemo(() => {
    const creatorCounts = new Map<string, number>();
    const holderCounts = new Map<string, number>();
    const projectCounts = new Map<string, number>();
    for (const column of PROGRESS_COLUMNS) {
      for (const todo of columns[column]) {
        const kind = todoCreatorKind(todo, meId);
        creatorCounts.set(kind, (creatorCounts.get(kind) ?? 0) + 1);
        projectCounts.set(todo.projectId, (projectCounts.get(todo.projectId) ?? 0) + 1);
        if (column === 'review') {
          const holder = holders.get(todo.id) ?? 'me';
          holderCounts.set(holder, (holderCounts.get(holder) ?? 0) + 1);
        }
      }
    }
    const byId = new Map(projects.map(project => [project.id, project]));
    return {
      creator: TODO_CREATOR_KINDS.map<Option>(key => ({
        key, label: t(`inbox.creator_${key}` as TKey), count: creatorCounts.get(key) ?? 0,
        badge: <Icon name={CREATOR_ICON[key]} size={13} className="text-content-tertiary" />,
      })),
      holder: GATE_HOLDERS.map<Option>(key => ({
        key, label: t(`inbox.holder_${key}` as TKey), count: holderCounts.get(key) ?? 0,
        badge: <Icon name={HOLDER_ICON[key]} size={13} className="text-content-tertiary" />,
      })),
      project: [...projectCounts]
        .map<Option>(([key, count]) => {
          const name = byId.get(key)?.name ?? '';
          return { key, label: name, count, badge: <ProjectAvatar name={name || '?'} iconUrl={byId.get(key)?.iconUrl} size={14} rounded={3} /> };
        })
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    };
  }, [columns, holders, projects, meId, t]);

  const touched = (list: Option[], hidden: Set<string>) => list.some(option => hidden.has(option.key));
  const active = [touched(options.creator, creators), touched(options.holder, holderSet), touched(options.project, projectSet)].filter(Boolean).length;
  const clear = () => { setCreators(new Set()); setHolderSet(new Set()); setProjectSet(new Set()); };

  const filterMenu = (
    <FilterMenu active={active} onClear={clear}>
      <Section label={t('inbox.filter_creator')} options={options.creator} hidden={creators} onChange={setCreators} />
      <View className="my-1 border-t border-line" />
      <Section label={t('inbox.filter_holder')} hint={t('inbox.filter_holder_hint', { review: t('inbox.col_review') })} options={options.holder} hidden={holderSet} onChange={setHolderSet} />
      <View className="my-1 border-t border-line" />
      <Section label={t('sidebar.projects')} options={options.project} hidden={projectSet} onChange={setProjectSet} empty={t('sidebar.no_projects')} />
    </FilterMenu>
  );
  return { shown, filterMenu };
}

function FilterMenu({ active, onClear, children }: { active: number; onClear: () => void; children: ReactNode }) {
  const { t } = useT();
  const { width: windowWidth } = useWindowDimensions();
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const width = 264;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('todos.filters')}
        onPress={event => setAnchor(anchorBelow(event))}
        className={`relative h-7 w-7 items-center justify-center rounded-md active:bg-surface-hover ${active > 0 ? 'bg-surface-secondary' : ''}`}
      >
        <Icon name="filter" size={13} className={active > 0 ? 'text-indigo-500' : 'text-content-tertiary'} />
        {active > 0 ? (
          <View className="absolute -right-1 -top-1 h-3.5 min-w-[14px] items-center justify-center rounded-full bg-indigo-500 px-1">
            <Text className="text-[9px] font-medium leading-none text-white">{active}</Text>
          </View>
        ) : null}
      </Pressable>
      {anchor ? (
        <RNModal visible transparent animationType="none" onRequestClose={() => setAnchor(null)}>
          <Pressable accessibilityRole="none" onPress={() => setAnchor(null)} className="absolute inset-0" />
          <View
            className="absolute rounded-lg border border-line bg-surface-elevated py-1 shadow-lg"
            style={{ top: anchor.y, left: Math.max(8, Math.min(anchor.x - width + 28, windowWidth - width - 8)), width, maxHeight: 480 }}
          >
            <View className="flex-row items-center px-3 pb-1 pt-1.5">
              <Text className="flex-1 text-[11px] font-medium text-content-tertiary">{t('todos.filters')}</Text>
              {active > 0 ? (
                <Pressable accessibilityRole="button" onPress={onClear}>
                  <Text className="text-[11px] font-medium text-indigo-500">{t('todos.clear_filters')}</Text>
                </Pressable>
              ) : null}
            </View>
            <ScrollView>{children}</ScrollView>
          </View>
        </RNModal>
      ) : null}
    </>
  );
}

function Section({ label, hint, options, hidden, onChange, empty }: {
  label: string; hint?: string; options: Option[]; hidden: Set<string>; onChange: (next: Set<string>) => void; empty?: string;
}) {
  return (
    <View className="px-3 py-1">
      <Text className="text-[11px] font-semibold uppercase tracking-wide text-content-tertiary">{label}</Text>
      {hint ? <Text className="mt-0.5 text-[11px] text-content-dim">{hint}</Text> : null}
      {options.length === 0 && empty ? <Text className="py-1 text-xs text-content-dim">{empty}</Text> : null}
      {options.map(option => {
        const checked = !hidden.has(option.key);
        return (
          <Pressable
            key={option.key}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
            onPress={() => {
              const next = new Set(hidden);
              if (checked) next.add(option.key); else next.delete(option.key);
              onChange(next);
            }}
            className="flex-row items-center gap-2 rounded-md py-1 active:bg-surface-secondary"
          >
            <View className={`h-3.5 w-3.5 items-center justify-center rounded border ${checked ? 'border-accent bg-accent' : 'border-line-strong bg-surface-inset'}`}>
              {checked ? <Icon name="check" size={10} color="#ffffff" /> : null}
            </View>
            {option.badge}
            <Text className="min-w-0 flex-1 text-xs text-content-secondary" numberOfLines={1}>{option.label}</Text>
            <Text className="text-[11px] tabular-nums text-content-tertiary">{option.count}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
