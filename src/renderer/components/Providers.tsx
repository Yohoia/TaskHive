// Provider nesting follows the original _layout's order (a subset — the shell-relevant slice of
// ErrorBoundary > ThemeProvider > SafeAreaProvider > AuthProvider > TeamProvider > …): the theme
// bootstraps at module scope (initTheme in app/_layout), session/teams/user load once, and the
// active team's data, unread topics and SSE stream follow the teamId.
import { useEffect, type ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useStore } from '../lib/store';
import { loadMe, loadSession, loadTeamData, loadTeams, subscribeTeamStream, subscribeTeamEvents, teamsStore, userStore } from '../lib/stores';
import { loadUnreadThreads } from '../lib/shell';
import { ErrorBoundary } from './ErrorBoundary';
import { desktopBridge } from '../lib/bridge';
import { chiefHref } from '../lib/shell';
import { toast } from '../lib/toast';

export function AppProviders({ children }: { children: ReactNode }) {
  const { teamId } = useStore(teamsStore);

  useEffect(() => {
    void loadSession();
    void loadTeams().catch(() => undefined);
    void loadMe();
  }, []);

  useEffect(() => {
    if (!teamId) return;
    void loadTeamData(teamId).catch(() => undefined);
    void loadUnreadThreads(teamId);
    return subscribeTeamStream(teamId);
  }, [teamId]);
  useEffect(() => subscribeTeamEvents(event => {
    if (!teamId) return;
    if (['notification', 'notifications_read', 'chief_thread_delete', 'reconnect'].includes(event.type)) void loadUnreadThreads(teamId);
    if (event.type !== 'notification' || !event.doc) return;
    const n = event.doc as { id: string; type: string; entityId: string; entityRef: { title: string }; snippet: string };
    if (document.visibilityState === 'visible' && document.hasFocus()) toast.info(n.snippet.slice(0, 200), { id: n.id });
    else if (userStore.get().me?.notificationPrefs?.push !== false) desktopBridge()?.notify({ id: n.id, title: n.entityRef.title, body: n.snippet,
      href: n.type === 'chief_message' ? chiefHref(teamId, n.entityId) : `/app/todo/${n.entityId}` });
  }), [teamId]);

  return (
    <ErrorBoundary>
      <SafeAreaProvider>{children}</SafeAreaProvider>
    </ErrorBoundary>
  );
}
