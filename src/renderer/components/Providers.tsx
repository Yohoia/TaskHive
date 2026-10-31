// Provider nesting follows the original _layout's order (a subset — the shell-relevant slice of
// ErrorBoundary > ThemeProvider > SafeAreaProvider > AuthProvider > TeamProvider > …): the theme
// bootstraps at module scope (initTheme in app/_layout), session/teams/user load once, and the
// active team's data, unread topics and SSE stream follow the teamId.
import { useEffect, type ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useStore } from '../lib/store';
import { loadMe, loadSession, loadTeamData, loadTeams, subscribeTeamStream, teamsStore } from '../lib/stores';
import { loadUnreadThreads } from '../lib/shell';
import { ErrorBoundary } from './ErrorBoundary';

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

  return (
    <ErrorBoundary>
      <SafeAreaProvider>{children}</SafeAreaProvider>
    </ErrorBoundary>
  );
}
