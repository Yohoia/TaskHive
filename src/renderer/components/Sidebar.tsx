// Sidebar — the original's navigation (web-beautified entry module 1226): the team header (h-11,
// border-b) with the collapse control and the team switcher, Search and New task, the Workspace
// section whose topics are the Chief threads ("New topic" first, the topic filter, the unread
// badge, the five-row limit with "Show all"), Schedules, connections/skills/usage, the Projects
// section (New project first, admins only; pinned projects lead) and the Resources section, then
// Settings and the user row. Rows follow the original's row component (px-2 py-1.5 gap-2.5, a
// 20px badge slot, text-xs labels when docked); collapse states persist under the original's
// localStorage keys. Collapsed (docked, not expanded) it is the 52px icon rail.
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { avatarInitial } from '../../../packages/core/src/avatar';
import { useStore } from '../lib/store';
import { getItem, setItem } from '../lib/storage';
import {
  chiefStore, currentThreadIdOf, membersStore, openNewTodo, projectsStore, sessionStore, switchTeam,
  teamsLoadedStore, teamsStore, threadsStore, userStore, type ChiefThread, type Project,
} from '../lib/stores';
import { selectTopic, sidebarProjects, SIDEBAR_PROJECT_LIMIT, startNewTopic, threadLabel, unreadThreadsStore, openTopLevel } from '../lib/shell';
import { hotkeyLabel, settingsKeysLabel, useGlobalHotkey } from '../lib/hotkeys';
import { isTeamAdmin } from '../lib/chief';
import { togglePinProject } from '../lib/todos';
import { useT, type TKey } from '../lib/i18n';
import { localizeApiError } from '../lib/apiErrors';
import { toast } from '../lib/toast';
import { Icon, type IconName } from './icons';
import { useDrawer } from './AppDrawer';
import { ProjectAvatar } from './ProjectAvatar';
import { anchorBelow, openActionMenu, type ActionItem } from './ContextMenu';
import { copyTopicLink, deleteTopic, editTopicTitle } from './chat/topicActions';
import { openSearch } from './search/GlobalSearch';

const PROJECTS_EXPANDED_KEY = 'tds.sidebarProjectsExpanded';
const PROJECTS_KEY = 'tds.sidebarProjectsCollapsed';
const RESOURCES_KEY = 'tds.sidebarResourcesCollapsed';
const TOPICS_EXPANDED_KEY = 'tds.sidebarTopicsExpanded';
const TOPICS_KEY = 'tds.sidebarTopicsCollapsed';
const FILTER_KEY = 'tds.sidebarTopicsFilter';

const TOPIC_FILTERS = ['all', 'failed', 'needs_user', 'unread'] as const;
type TopicFilter = (typeof TOPIC_FILTERS)[number];

interface NavLink { href: string; labelKey: TKey; icon: IconName }
const TOOL_LINKS: NavLink[] = [
  { href: '/resources/connections', labelKey: 'sidebar.connections', icon: 'grid' },
  { href: '/resources/skills', labelKey: 'sidebar.skills', icon: 'puzzle' },
  { href: '/resources/usage', labelKey: 'sidebar.usage', icon: 'usage' },
];
const RESOURCE_LINKS: NavLink[] = [
  { href: '/resources/machines', labelKey: 'sidebar.machines', icon: 'machine' },
  { href: '/resources/providers', labelKey: 'sidebar.providers', icon: 'layers' },
  { href: '/resources/secrets', labelKey: 'sidebar.secrets', icon: 'key' },
];

type PressAnchor = Parameters<typeof anchorBelow>[0];

const iconTone = (active?: boolean) => (active ? 'text-content' : 'text-content-secondary');

// A persisted "1"/"0" toggle (the original's Z helper).
function useStoredFlag(key: string): [boolean, () => void] {
  const [value, setValue] = useState(() => getItem(key) === '1');
  return [value, () => { setValue(!value); setItem(key, value ? '0' : '1'); }];
}

// A topic failed when its last turn failed and it is not running again. Waiting-on-you comes
// from the topic brief, which only the runtime writes — none locally yet.
const threadFailed = (thread: ChiefThread) => thread.lastTurnFailed && !thread.activeRun;
const threadNeedsUser = (_thread: ChiefThread) => false;

function BadgeSlot({ children }: { children?: ReactNode }) {
  return <View className="h-5 w-5 items-center justify-center">{children}</View>;
}

function Kbd({ label }: { label: string }) {
  return (
    <View className="h-5 items-center justify-center rounded-sm border border-line px-1">
      <Text className="text-[10px] text-content-tertiary">{label}</Text>
    </View>
  );
}

function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View className="h-4 min-w-4 items-center justify-center rounded-full bg-indigo-500 px-1">
      <Text className="text-[10px] font-medium text-white">{count > 99 ? '99+' : count}</Text>
    </View>
  );
}

const DOUBLE_PRESS_MS = 300;

// The original's row (le): badge, label, trailing; double press and context menu when given.
function Row({ badge, label, labelClassName, active, trailing, onPress, onDoublePress, onContextMenu, accessibilityLabel }: {
  badge?: ReactNode; label: ReactNode; labelClassName?: string; active?: boolean; trailing?: ReactNode;
  onPress: () => void; onDoublePress?: () => void; onContextMenu?: (at: { x: number; y: number }) => void; accessibilityLabel?: string;
}) {
  const [lastPress, setLastPress] = useState(0);
  const contextProps = onContextMenu
    ? { onContextMenu: (event: { preventDefault: () => void; clientX: number; clientY: number }) => { event.preventDefault(); onContextMenu({ x: event.clientX, y: event.clientY }); } }
    : {};
  return (
    <Pressable
      {...(contextProps as object)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (typeof label === 'string' ? label : undefined)}
      onPress={() => {
        const now = Date.now();
        if (onDoublePress && now - lastPress < DOUBLE_PRESS_MS) {
          setLastPress(0);
          onDoublePress();
          return;
        }
        setLastPress(now);
        onPress();
      }}
      onLongPress={onContextMenu ? event => onContextMenu({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }) : undefined}
      className={`flex-row items-center gap-2.5 rounded-md px-2 py-1.5 active:bg-surface-secondary ${active ? 'bg-surface-secondary' : ''}`}
    >
      {badge}
      {typeof label === 'string' ? <Text className={`flex-1 ${labelClassName ?? ''}`} numberOfLines={1}>{label}</Text> : label}
      {trailing}
    </Pressable>
  );
}

function NavItem({ label, icon, active, trailing, onPress, compact }: {
  label: string; icon: IconName; active?: boolean; trailing?: ReactNode; onPress: () => void; compact: boolean;
}) {
  return (
    <View className="px-2 py-0.5">
      <Row
        badge={<BadgeSlot><Icon name={icon} size={16} className={iconTone(active)} /></BadgeSlot>}
        label={label}
        active={active}
        labelClassName={`${compact ? 'text-xs' : 'text-sm'} font-medium ${active ? 'text-content' : 'text-content-secondary'}`}
        trailing={trailing}
        onPress={onPress}
      />
    </View>
  );
}

function Chevron({ collapsed }: { collapsed: boolean }) {
  return (
    <BadgeSlot>
      <View style={{ transform: [{ rotate: collapsed ? '-90deg' : '0deg' }] }}>
        <Icon name="chevronDown" size={14} className="text-content-tertiary" />
      </View>
    </BadgeSlot>
  );
}

function SectionHeader({ label, icon, collapsed, holdsActive, compact, onToggle }: {
  label: string; icon: IconName; collapsed: boolean; holdsActive: boolean; compact: boolean; onToggle: () => void;
}) {
  const { t } = useT();
  const active = collapsed && holdsActive;
  return (
    <View className="px-2 py-0.5">
      <Row
        accessibilityLabel={t(collapsed ? 'sidebar.expand_section' : 'sidebar.collapse_section', { name: label })}
        active={active}
        badge={<BadgeSlot><Icon name={icon} size={16} className={iconTone(active)} /></BadgeSlot>}
        label={label}
        labelClassName={`${compact ? 'text-xs' : 'text-sm'} font-medium ${active ? 'text-content' : 'text-content-secondary'}`}
        trailing={<Chevron collapsed={collapsed} />}
        onPress={onToggle}
      />
    </View>
  );
}

function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return open ? <View style={{ paddingLeft: 16 }}>{children}</View> : null;
}

function SkeletonRow({ labelWidth }: { labelWidth: string }) {
  return (
    <View className="px-2 py-0.5">
      <View className="flex-row items-center gap-2.5 px-2 py-1.5">
        <View className="h-5 w-5 animate-pulse rounded-sm bg-surface-tertiary" />
        <View className={`h-3 animate-pulse rounded bg-surface-tertiary ${labelWidth}`} />
      </View>
    </View>
  );
}

function TextLink({ label, className, badge, onPress }: { label: string; className: string; badge?: ReactNode; onPress: () => void }) {
  return (
    <View className="px-2 py-0.5">
      <Row badge={badge} label={label} labelClassName={className} onPress={onPress} />
    </View>
  );
}

function InlineRename({ initial, placeholder, className, onCommit, onClose }: {
  initial: string; placeholder?: string; className: string; onCommit: (value: string) => void; onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [done, setDone] = useState(false);
  const finish = (commit: boolean) => {
    if (done) return;
    setDone(true);
    const next = value.trim();
    if (commit && next && next !== initial) onCommit(next);
    onClose();
  };
  return (
    <TextInput
      autoFocus
      selectTextOnFocus
      value={value}
      onChangeText={setValue}
      placeholder={placeholder}
      placeholderTextColor="rgb(var(--text-tertiary) / 1)"
      className={`flex-1 p-0 ${className}`}
      onSubmitEditing={() => finish(true)}
      onBlur={() => finish(true)}
      onKeyPress={event => { if (event.nativeEvent.key === 'Escape') finish(false); }}
    />
  );
}

function TopicRow({ thread, active, unread, compact, onPress }: {
  thread: ChiefThread; active: boolean; unread: boolean; compact: boolean; onPress: () => void;
}) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const label = threadLabel(t, thread);
  const size = compact ? 'text-xs' : 'text-sm';
  const failed = threadFailed(thread);
  const items: ActionItem[] = [
    { label: t('chief.rename_conversation'), icon: 'pencil', onPress: () => setEditing(true) },
    { label: t('todos.copy_link'), icon: 'copy', onPress: () => void copyTopicLink(thread) },
    { label: t('chief.delete_conversation'), icon: 'trash', danger: true, onPress: () => void deleteTopic(thread) },
  ];
  return (
    <View className="px-2 py-0.5">
      <Row
        badge={(
          <BadgeSlot>
            <Icon name="messageSquare" size={14} className="text-content-tertiary" />
            {failed ? <View className="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-red-500" /> : null}
          </BadgeSlot>
        )}
        label={editing ? (
          <InlineRename
            initial={thread.title ?? ''}
            placeholder={t('chief.conversation_title_placeholder')}
            className={`${size} font-medium text-content`}
            onCommit={value => void editTopicTitle(thread, value).catch(() => undefined)}
            onClose={() => setEditing(false)}
          />
        ) : label}
        accessibilityLabel={label}
        active={active}
        labelClassName={`${size} ${thread.title ? (active || unread ? 'font-medium text-content' : 'font-medium text-content-secondary') : 'italic text-content-tertiary'}`}
        onPress={onPress}
        onDoublePress={compact ? () => setEditing(true) : undefined}
        onContextMenu={at => openActionMenu({ ...at, title: label, items })}
      />
    </View>
  );
}

function ProjectRow({ project, active, pinned, compact, onPress }: {
  project: Project; active: boolean; pinned: boolean; compact: boolean; onPress: () => void;
}) {
  const { t } = useT();
  return (
    <View className="px-2 py-0.5">
      <Row
        badge={<ProjectAvatar name={project.name} iconUrl={project.iconUrl} />}
        label={project.name}
        active={active}
        labelClassName={`${compact ? 'text-xs' : 'text-sm'} font-medium ${active ? 'text-content' : 'text-content-secondary'}`}
        trailing={pinned ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('project.unpin')}
            onPress={() => void togglePinProject(project.id).catch(error => toast.error(localizeApiError(t, error)))}
            className="h-5 w-5 items-center justify-center rounded-sm active:opacity-70"
          >
            <Icon name="pin" size={12} className="text-indigo-500" />
          </Pressable>
        ) : undefined}
        onPress={onPress}
      />
    </View>
  );
}

// The team row of the header: collapse control (docked) or the team glyph, the team name, the
// plan badge; a chevron opens the switcher (teams, new team, team settings).
function TeamHeader({ onOpen, onCollapse, active }: { onOpen: () => void; onCollapse?: () => void; active: boolean }) {
  const { t, locale } = useT();
  const router = useRouter();
  const { teams, teamId } = useStore(teamsStore);
  const loaded = useStore(teamsLoadedStore);
  const team = teams.find(candidate => candidate.id === teamId) ?? null;
  const openSwitcher = (target: PressAnchor) => {
    const created = (ts: number) => new Date(ts).toLocaleDateString(locale === 'en' ? 'en-US' : locale, { year: 'numeric', month: 'numeric', day: 'numeric' });
    openActionMenu({
      ...anchorBelow(target),
      width: 260,
      title: t('team_switcher.select_team'),
      items: [
        ...teams.map(candidate => ({
          label: candidate.name,
          selected: candidate.id === teamId,
          subtitle: `${candidate.plan.toUpperCase()} · ${t('team_switcher.created_on', { date: created(candidate.createdAt) })}`,
          section: 'teams',
          onPress: () => { if (candidate.id !== teamId) switchTeam(candidate.id); },
        })),
        { label: t('team.settings'), icon: 'settings' as IconName, section: 'manage', onPress: () => router.push('/team/settings') },
        { label: t('new_team.title'), icon: 'plus' as IconName, section: 'manage', onPress: () => router.push('/team/new') },
      ],
    });
  };
  return (
    <View className="h-11 justify-center">
      <Pressable
        accessibilityRole="button"
        onPress={onOpen}
        className={`flex-row items-center gap-2.5 rounded-md px-2 py-1.5 active:bg-surface-secondary ${active ? 'bg-surface-secondary' : ''}`}
      >
        {onCollapse ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('sidebar.collapse_sidebar')}
            onPress={onCollapse}
            className="-m-1 h-7 w-7 items-center justify-center rounded-md active:bg-surface-hover"
          >
            <Icon name="panelCollapse" size={16} strokeWidth={1.8} className="text-content-tertiary" />
          </Pressable>
        ) : (
          <BadgeSlot><Icon name="users" size={16} className={iconTone(active)} /></BadgeSlot>
        )}
        {!loaded ? (
          <View className="h-4 w-28 animate-pulse rounded bg-surface-tertiary" />
        ) : (
          <View className="min-w-0 flex-1 flex-row items-start">
            <Text className={`shrink text-sm font-medium ${team ? 'text-content' : 'text-content-tertiary'}`} numberOfLines={1}>{team?.name ?? t('team.settings')}</Text>
            {team ? (
              <View className="-mt-1 ml-0.5 shrink-0 rounded bg-surface-tertiary px-0.5">
                <Text className="text-[8px] font-semibold leading-[11px] tracking-wide text-content-dim">{team.plan.toUpperCase()}</Text>
              </View>
            ) : null}
          </View>
        )}
        {teams.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('team_switcher.select_team')}
            onPress={event => openSwitcher(event)}
            className="h-5 w-5 items-center justify-center rounded-sm active:opacity-70"
          >
            <Icon name="chevronDown" size={12} className="text-content-dim" />
          </Pressable>
        ) : null}
      </Pressable>
    </View>
  );
}

// Rail button (ge): 24px square, tooltip via accessibilityLabel.
function RailButton({ label, active, onPress, children }: { label: string; active?: boolean; onPress: (target: PressAnchor) => void; children: ReactNode }) {
  return (
    <View className="h-9 justify-center">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={event => onPress(event)}
        className={`relative h-6 w-6 items-center justify-center rounded-md active:bg-surface-secondary ${active ? 'bg-surface-secondary' : ''}`}
      >
        {children}
      </Pressable>
    </View>
  );
}

export function Sidebar() {
  const { t } = useT();
  const pathname = usePathname();
  const router = useRouter();
  const { docked, expanded, close, collapse, expand } = useDrawer();
  const compact = docked;
  const projects = useStore(projectsStore);
  const threads = useStore(threadsStore);
  const { selected, threadsLoaded } = useStore(chiefStore);
  const members = useStore(membersStore);
  const { session } = useStore(sessionStore);
  const { me: user } = useStore(userStore);
  const unread = useStore(unreadThreadsStore);
  const teamsLoaded = useStore(teamsLoadedStore);

  const [projectsExpanded, toggleProjectsExpanded] = useStoredFlag(PROJECTS_EXPANDED_KEY);
  const [projectsCollapsed, toggleProjects] = useStoredFlag(PROJECTS_KEY);
  const [resourcesCollapsed, toggleResources] = useStoredFlag(RESOURCES_KEY);
  const [topicsExpanded, toggleTopicsExpanded] = useStoredFlag(TOPICS_EXPANDED_KEY);
  const [topicsCollapsed, toggleTopics] = useStoredFlag(TOPICS_KEY);
  const [filter, setFilterState] = useState<TopicFilter>(() => TOPIC_FILTERS.find(key => key === getItem(FILTER_KEY)) ?? 'all');
  const setFilter = (next: TopicFilter) => { setFilterState(next); setItem(FILTER_KEY, next); };

  const onBoard = pathname === '/';
  const drafting = currentThreadIdOf(threads, selected, threadsLoaded) === null;
  const activeThreadId = onBoard && !drafting ? currentThreadIdOf(threads, selected, threadsLoaded) : null;
  const isUnread = (thread: ChiefThread) => unread.has(thread.id) && thread.id !== activeThreadId;
  const matchesFilter = (thread: ChiefThread, key: TopicFilter) =>
    key === 'all' ? true : key === 'failed' ? threadFailed(thread) : key === 'needs_user' ? threadNeedsUser(thread) : isUnread(thread);
  const filtered = threads.filter(thread => matchesFilter(thread, filter));
  const counts = Object.fromEntries(TOPIC_FILTERS.map(key => [key, threads.filter(thread => matchesFilter(thread, key)).length])) as Record<TopicFilter, number>;
  const failedCount = threads.filter(threadFailed).length;
  const attention = filter === 'all' ? failedCount : filter === 'unread' ? 0 : filtered.length;
  const activeInList = !!activeThreadId && filtered.some(thread => thread.id === activeThreadId);
  const topics = sidebarProjects(filtered, [], { expanded: topicsExpanded, activeId: activeThreadId });
  const topicsMore = filtered.length > SIDEBAR_PROJECT_LIMIT
    ? (topicsExpanded ? t('sidebar.show_fewer_projects') : t('sidebar.show_all_projects', { count: topics.hidden }))
    : null;

  // ⌥↑ / ⌥↓ walk the topics (New topic sits above the first) while the workspace is open.
  const step = (delta: number) => {
    const ids: (string | null)[] = [null, ...filtered.map(thread => thread.id)];
    const at = drafting ? 0 : ids.indexOf(activeThreadId);
    const next = at < 0 ? (delta > 0 ? 1 : 0) : at + delta;
    const id = ids[next];
    if (next === at || id === undefined) return;
    if (id) selectTopic(id); else startNewTopic();
    if (!docked) close();
  };
  const topicKeys = onBoard && threadsLoaded;
  useGlobalHotkey(topicKeys ? () => step(-1) : null, 'prevTopic');
  useGlobalHotkey(topicKeys ? () => step(1) : null, 'nextTopic');

  const resourcesActive = RESOURCE_LINKS.some(link => pathname.startsWith(link.href));
  const activeProjectId = pathname.match(/^\/project\/([^/]+)/)?.[1] ?? null;
  const pinned = user?.pinnedProjectIds ?? [];
  const projectList = sidebarProjects(projects, pinned, { expanded: projectsExpanded, activeId: activeProjectId });
  const projectsMore = projects.length > SIDEBAR_PROJECT_LIMIT
    ? (projectsExpanded ? t('sidebar.show_fewer_projects') : t('sidebar.show_all_projects', { count: projectList.hidden }))
    : null;
  const isAdmin = isTeamAdmin(members, session?.esUserId);
  const projectsLoaded = teamsLoaded;
  const showProjects = !projectsLoaded || projects.length > 0 || isAdmin;
  const searchKey = hotkeyLabel('search');
  const newTodoKey = hotkeyLabel('newTodo');
  const settingsKey = settingsKeysLabel();
  const onSettings = pathname.startsWith('/settings');
  const me = members.find(member => member.actorId === session?.esUserId)?.actor ?? null;

  // Same destination → just close the drawer; otherwise open it at the top level.
  const go = (href: string) => {
    if (pathname === href) close();
    else openTopLevel(href);
  };
  const run = (action: () => void) => { action(); if (!docked) close(); };
  useGlobalHotkey(docked ? () => go('/settings') : null, 'settings');
  const withKey = (label: string, key: string | null) => (key ? `${label} ${key}` : label);

  if (docked && !expanded) {
    const railMenu = (target: PressAnchor, title: string, items: ActionItem[]) => openActionMenu({ ...anchorBelow(target), title, width: 240, items });
    return (
      <View className="flex-1 items-center">
        <View className="h-11 w-full items-center justify-center border-b border-line">
          <RailButton label={withKey(t('sidebar.expand_sidebar'), hotkeyLabel('sidebar'))} onPress={expand}>
            <Icon name="panelExpand" size={16} strokeWidth={1.8} className="text-content-tertiary" />
          </RailButton>
        </View>
        <ScrollView className="w-full flex-1" contentContainerStyle={{ alignItems: 'center', paddingTop: 10, paddingBottom: 4 }}>
          <RailButton label={withKey(t('search.title'), searchKey)} onPress={() => openSearch('rail')}>
            <Icon name="search" size={16} className={iconTone()} />
          </RailButton>
          <RailButton label={withKey(t('sidebar.new_task'), newTodoKey)} onPress={() => openNewTodo()}>
            <Icon name="plus" size={16} className={iconTone()} />
          </RailButton>
          <RailButton label={t('sidebar.workspace')} active={onBoard} onPress={() => go('/')}>
            <Icon name="kanban" size={16} className={iconTone(onBoard)} />
            {failedCount > 0 ? (
              <View className="absolute -right-0.5 -top-0.5 h-3.5 min-w-[14px] items-center justify-center rounded-full bg-indigo-500 px-0.5">
                <Text className="text-[9px] font-medium leading-none text-white">{failedCount > 9 ? '9+' : failedCount}</Text>
              </View>
            ) : null}
          </RailButton>
          <RailButton label={t('schedule.title')} active={pathname.startsWith('/schedules')} onPress={() => go('/schedules')}>
            <Icon name="clock" size={16} className={iconTone(pathname.startsWith('/schedules'))} />
          </RailButton>
          {TOOL_LINKS.map(link => (
            <RailButton key={link.href} label={t(link.labelKey)} active={pathname.startsWith(link.href)} onPress={() => go(link.href)}>
              <Icon name={link.icon} size={16} className={iconTone(pathname.startsWith(link.href))} />
            </RailButton>
          ))}
          {showProjects ? (
            <RailButton
              label={t('sidebar.projects')}
              active={activeProjectId !== null}
              onPress={target => railMenu(target, t('sidebar.projects'), [
                ...(isAdmin ? [{ label: t('sidebar.new_project'), icon: 'plus' as IconName, onPress: () => router.push('/project/new') }] : []),
                ...sidebarProjects(projects, pinned, { expanded: true }).visible.map(project => ({
                  label: project.name,
                  prefix: <ProjectAvatar name={project.name} iconUrl={project.iconUrl} size={16} />,
                  selected: project.id === activeProjectId,
                  onPress: () => go(`/project/${project.id}`),
                })),
              ])}
            >
              <Icon name="folder" size={16} className={iconTone(activeProjectId !== null)} />
            </RailButton>
          ) : null}
          <RailButton
            label={t('sidebar.resources')}
            active={resourcesActive}
            onPress={target => railMenu(target, t('sidebar.resources'), RESOURCE_LINKS.map(link => ({
              label: t(link.labelKey), icon: link.icon, selected: pathname.startsWith(link.href), onPress: () => go(link.href),
            })))}
          >
            <Icon name="database" size={16} className={iconTone(resourcesActive)} />
          </RailButton>
        </ScrollView>
        <View className="w-full items-center border-t border-line pt-1.5">
          <RailButton label={withKey(t('sidebar.settings'), settingsKey)} active={onSettings} onPress={() => go('/settings')}>
            <Icon name="settings" size={16} className={iconTone(onSettings)} />
          </RailButton>
          <UserRow collapsed name={me?.displayName ?? session?.user?.name ?? t('local_user')} initial={me ? avatarInitial(me) : '?'} />
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1">
      <View className="h-11 border-b border-line px-2">
        <TeamHeader active={pathname.startsWith('/team')} onOpen={() => go('/team')} onCollapse={docked ? collapse : undefined} />
      </View>
      <ScrollView className="flex-1" contentContainerStyle={{ paddingTop: 10, paddingBottom: 4 }}>
        <NavItem
          compact={compact}
          icon="search"
          label={t('search.title')}
          onPress={() => run(() => openSearch('sidebar'))}
          trailing={compact && searchKey ? <Kbd label={searchKey} /> : undefined}
        />
        <NavItem
          compact={compact}
          icon="plus"
          label={t('sidebar.new_task')}
          onPress={() => run(() => openNewTodo())}
          trailing={compact && newTodoKey ? <Kbd label={newTodoKey} /> : undefined}
        />

        {/* Workspace: its section holds the Chief topics. */}
        <View className="px-2 py-0.5">
          <Row
            accessibilityLabel={t(topicsCollapsed ? 'sidebar.expand_section' : 'sidebar.collapse_section', { name: t('sidebar.workspace') })}
            badge={<BadgeSlot><Icon name="kanban" size={16} className={iconTone(onBoard)} /></BadgeSlot>}
            label={t('sidebar.workspace')}
            active={onBoard && (topicsCollapsed || (activeThreadId ? !activeInList : !drafting))}
            labelClassName={`${compact ? 'text-xs' : 'text-sm'} font-medium ${onBoard ? 'text-content' : 'text-content-secondary'}`}
            trailing={(
              <>
                <UnreadBadge count={attention} />
                {threads.length > 0 || filter !== 'all' ? <TopicFilterButton value={filter} counts={counts} onChange={setFilter} /> : null}
                <Chevron collapsed={topicsCollapsed} />
              </>
            )}
            onPress={toggleTopics}
          />
        </View>
        <Fold open={!topicsCollapsed}>
          <NavItem compact={compact} icon="plus" label={t('chief.new_conversation')} active={onBoard && drafting} onPress={() => run(startNewTopic)} />
          {!threadsLoaded ? (
            <>
              <SkeletonRow labelWidth="w-28" />
              <SkeletonRow labelWidth="w-20" />
            </>
          ) : filtered.length === 0 && filter !== 'all' ? (
            <View className="px-2 py-0.5">
              <View className="flex-row items-center gap-2.5 px-2 py-1.5">
                <BadgeSlot />
                <Text className={`flex-1 ${compact ? 'text-xs' : 'text-sm'} text-content-tertiary`} numberOfLines={1}>{t('sidebar.topic_filter_empty')}</Text>
              </View>
            </View>
          ) : (
            topics.visible.map(thread => (
              <TopicRow
                key={thread.id}
                thread={thread}
                compact={compact}
                active={thread.id === activeThreadId}
                unread={isUnread(thread)}
                onPress={() => run(() => selectTopic(thread.id))}
              />
            ))
          )}
          {topicsMore ? <TextLink label={topicsMore} className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-content-tertiary`} onPress={toggleTopicsExpanded} /> : null}
          {filter !== 'all' ? (
            <TextLink
              label={t('sidebar.topic_filter_clear')}
              className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-indigo-500`}
              badge={<BadgeSlot><Icon name="x" size={14} className="text-indigo-500" /></BadgeSlot>}
              onPress={() => setFilter('all')}
            />
          ) : null}
        </Fold>

        <NavItem compact={compact} icon="clock" label={t('schedule.title')} active={pathname.startsWith('/schedules')} onPress={() => go('/schedules')} />
        {TOOL_LINKS.map(link => (
          <NavItem key={link.href} compact={compact} icon={link.icon} label={t(link.labelKey)} active={pathname.startsWith(link.href)} onPress={() => go(link.href)} />
        ))}

        {showProjects ? (
          <>
            <SectionHeader label={t('sidebar.projects')} icon="folder" collapsed={projectsCollapsed} holdsActive={activeProjectId !== null} compact={compact} onToggle={toggleProjects} />
            <Fold open={!projectsCollapsed}>
              {isAdmin ? <NavItem compact={compact} icon="plus" label={t('sidebar.new_project')} onPress={() => run(() => router.push('/project/new'))} /> : null}
              {!projectsLoaded ? (
                <>
                  <SkeletonRow labelWidth="w-24" />
                  <SkeletonRow labelWidth="w-16" />
                  <SkeletonRow labelWidth="w-20" />
                </>
              ) : (
                projectList.visible.map(project => (
                  <ProjectRow
                    key={project.id}
                    project={project}
                    compact={compact}
                    active={pathname === `/project/${project.id}`}
                    pinned={pinned.includes(project.id)}
                    onPress={() => go(`/project/${project.id}`)}
                  />
                ))
              )}
              {projectsMore ? <TextLink label={projectsMore} className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-content-tertiary`} onPress={toggleProjectsExpanded} /> : null}
            </Fold>
          </>
        ) : null}

        <SectionHeader label={t('sidebar.resources')} icon="database" collapsed={resourcesCollapsed} holdsActive={resourcesActive} compact={compact} onToggle={toggleResources} />
        <Fold open={!resourcesCollapsed}>
          {RESOURCE_LINKS.map(link => (
            <NavItem key={link.href} compact={compact} icon={link.icon} label={t(link.labelKey)} active={pathname.startsWith(link.href)} onPress={() => go(link.href)} />
          ))}
        </Fold>
      </ScrollView>

      <View className="border-t border-line">
        <View className="pt-1.5">
          <NavItem
            compact={compact}
            icon="settings"
            label={t('sidebar.settings')}
            active={onSettings}
            onPress={() => go('/settings')}
            trailing={compact && settingsKey ? <Kbd label={settingsKey} /> : undefined}
          />
        </View>
        <UserRow name={me?.displayName ?? session?.user?.name ?? t('local_user')} initial={me ? avatarInitial(me) : '?'} />
      </View>
    </View>
  );
}

function TopicFilterButton({ value, counts, onChange }: { value: TopicFilter; counts: Record<TopicFilter, number>; onChange: (next: TopicFilter) => void }) {
  const { t } = useT();
  const label = t('sidebar.topic_filter');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={event => openActionMenu({
        ...anchorBelow(event),
        title: label,
        items: TOPIC_FILTERS.map(key => ({
          label: t(`sidebar.topic_filter_${key}` as TKey),
          hint: counts[key] > 0 ? String(counts[key]) : undefined,
          prefix: key === 'failed' || key === 'needs_user'
            ? <View className={`h-1.5 w-1.5 rounded-full ${key === 'failed' ? 'bg-red-500' : 'bg-indigo-500'}`} />
            : <View className="h-1.5 w-1.5" />,
          selected: key === value,
          onPress: () => onChange(key),
        })),
      })}
      className="h-5 w-5 items-center justify-center rounded-sm active:opacity-70"
    >
      <Icon name="filter" size={12} className={value === 'all' ? 'text-content-tertiary' : 'text-indigo-500'} />
    </Pressable>
  );
}

// The account row at the bottom (the original's UserMenu trigger).
function UserRow({ name, initial, collapsed }: { name: string; initial: string; collapsed?: boolean }) {
  const { t } = useT();
  const pathname = usePathname();
  const active = pathname.startsWith('/account');
  return (
    <View className={collapsed ? 'items-center pb-1.5' : 'px-2 pb-1.5 pt-0.5'}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('sidebar.account')}
        onPress={() => openTopLevel('/account')}
        className={`flex-row items-center gap-2.5 rounded-md ${collapsed ? 'p-1' : 'px-2 py-1.5'} active:bg-surface-secondary ${active ? 'bg-surface-secondary' : ''}`}
      >
        <View className="h-6 w-6 items-center justify-center rounded-full bg-accent/15">
          <Text className="text-[11px] font-semibold text-accent">{initial.toUpperCase()}</Text>
        </View>
        {!collapsed ? <Text className="flex-1 text-xs font-medium text-content-secondary" numberOfLines={1}>{name}</Text> : null}
      </Pressable>
    </View>
  );
}
