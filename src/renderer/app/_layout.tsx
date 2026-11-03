import { SetupProvider } from '../components/setup/SetupProvider';
// Root layout, after the original's _layout (entry module 10): providers, then the shell — the
// drawer with the sidebar (hidden on /team/new), the route stack, the global search host, the
// new-todo modal and the app-wide hosts (toasts, topic dialogs, action menus). A user without a
// team is sent to /team/new once the team list has loaded; the desktop shell's navigate events
// and back shortcut route inside the app.
import '../global.css';
import { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AppDrawer } from '../components/AppDrawer';
import { AppProviders } from '../components/Providers';
import { Sidebar } from '../components/Sidebar';
import { NewTodoModal } from '../components/NewTodoModal';
import { ToastHost } from '../components/Toast';
import { ActionMenuHost } from '../components/ContextMenu';
import { TopicActionsHost } from '../components/chat/topicActions';
import { GlobalSearchHost } from '../components/search/GlobalSearch';
import { initTheme } from '../theme/tokens';
import { useStore } from '../lib/store';
import { teamsLoadedStore, teamsStore } from '../lib/stores';
import { desktopBridge } from '../lib/bridge';
import { openRoutePath } from '../lib/shell';
import { useGlobalHotkey } from '../lib/hotkeys';

// The stored theme reaches <html> before the first paint — the original did the same with an
// inline boot script in its HTML shell.
initTheme();

function Shell() {
  const segments = useSegments() as string[];
  const router = useRouter();
  const loaded = useStore(teamsLoadedStore);
  const { teams, teamId } = useStore(teamsStore);
  const onTeamNew = segments[0] === 'team' && segments[1] === 'new';

  useEffect(() => {
    if (loaded && !onTeamNew && teams.length === 0) router.replace('/team/new');
  }, [loaded, onTeamNew, teams.length, router]);

  useEffect(() => desktopBridge()?.onNavigate(href => { openRoutePath(href); }), []);
  useGlobalHotkey(desktopBridge() ? () => { if (router.canGoBack()) router.back(); } : null, 'back');
  // ⌘/ — the original toggles its keymap sheet from the user menu; here it opens the same list
  // on the settings page's Shortcuts tab.
  useGlobalHotkey(!onTeamNew ? () => router.push({ pathname: '/settings', params: { tab: 'shortcuts' } }) : null, 'keymap');

  const withSidebar = !onTeamNew;
  return (
    <>
      <AppDrawer sidebar={withSidebar ? <Sidebar /> : null}>
        <Stack screenOptions={{ headerShown: false }} />
        <GlobalSearchHost enabled={withSidebar} />
      </AppDrawer>
      <NewTodoModal hotkeysEnabled={withSidebar && !!teamId} />
      <TopicActionsHost />
      <ActionMenuHost />
      <ToastHost />
    </>
  );
}

export default function RootLayout() {
  return (
    <AppProviders>
      <StatusBar style="auto" />
      <SetupProvider><Shell /></SetupProvider>
    </AppProviders>
  );
}
