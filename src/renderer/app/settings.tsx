// /settings (original settings route 1591 + SETTINGS_TABS 1600): one page with tabs General /
// Account / Notifications / API keys / MCP / Shortcuts, synced with `?tab=` (unknown values fall
// back to General). Shortcuts only shows on the desktop layout, as in the original.
import { useWindowDimensions, View } from 'react-native';
import { PageShell } from '../components/PageShell';
import { Tabs, useTabParam } from '../components/ui';
import { GeneralSettings } from '../components/settings/GeneralSettings';
import { AccountSettings } from '../components/settings/AccountSettings';
import { NotificationSettings } from '../components/settings/NotificationSettings';
import { ApiKeysSettings } from '../components/settings/ApiKeysSettings';
import { McpSettings } from '../components/settings/McpSettings';
import { ShortcutsSettings } from '../components/settings/ShortcutsSettings';
import { SETTINGS_TABS, type SettingsTab } from '../lib/settings';
import { keymapRows } from '../lib/hotkeys';
import { useT } from '../lib/i18n';

export default function SettingsPage() {
  const { t } = useT();
  const desktopLayout = useWindowDimensions().width >= 768;
  const tabs = SETTINGS_TABS.filter(({ key }) => key !== 'shortcuts' || (desktopLayout && keymapRows().length > 0));
  const [tab, setTab] = useTabParam<SettingsTab>(tabs.map(({ key }) => key));
  return (
    <PageShell title={t('settings.title')}>
      <View className="mt-4 gap-4">
        <Tabs value={tab} tabs={tabs.map(({ key, labelKey }) => ({ key, label: t(labelKey) }))} onChange={setTab} />
        {tab === 'general' ? <GeneralSettings /> : null}
        {tab === 'account' ? <AccountSettings /> : null}
        {tab === 'notifications' ? <NotificationSettings /> : null}
        {tab === 'api-keys' ? <ApiKeysSettings /> : null}
        {tab === 'mcp' ? <McpSettings onOpenApiKeys={() => setTab('api-keys')} /> : null}
        {tab === 'shortcuts' ? <ShortcutsSettings /> : null}
      </View>
    </PageShell>
  );
}
