// Member page, after the original's resources/members/[id] (web-beautified entry module 1566): a
// human member's avatar, name, email, role and join date. Agents have their own page, so an agent
// id redirects there. The local build has no avatar upload, so only the initial is shown.
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { Redirect, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { PageShell } from '../../../components/PageShell';
import { LoadingRow } from '../../../components/ui';
import { avatarInitial } from '../../../../../packages/core/src/avatar';
import { useStore } from '../../../lib/store';
import { loadMembers, membersStore, teamsStore } from '../../../lib/stores';
import { bcp47, useT } from '../../../lib/i18n';

export default function MemberDetailPage() {
  const { t, locale } = useT();
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const { teamId } = useStore(teamsStore);
  const members = useStore(membersStore);
  const [loaded, setLoaded] = useState(false);

  useFocusEffect(useCallback(() => {
    if (teamId) void loadMembers(teamId).then(() => setLoaded(true));
  }, [teamId]));

  const member = members.find(row => row.actorId === id);
  if (member?.memberType === 'agent') return <Redirect href={`/resources/agents/${id}`} />;
  const actor = member?.memberType === 'user' ? member.actor : null;

  return (
    <PageShell title={actor?.displayName || name || t('member_page.title')}>
      <View className="mt-4">
        {!loaded && !member ? (
          <LoadingRow label={t('loading')} />
        ) : !member ? (
          <Text className="py-8 text-center text-sm text-content-tertiary">{t('member_page.not_found')}</Text>
        ) : (
          <View className="gap-4">
            <View className="items-center py-2">
              <View className="h-20 w-20 items-center justify-center rounded-full bg-accent/15">
                <Text className="text-3xl font-semibold text-accent">{actor ? avatarInitial(actor).toUpperCase() : '?'}</Text>
              </View>
            </View>
            <View className="overflow-hidden rounded-xl border border-line">
              <Row label={t('fields.name')} value={actor?.displayName || '—'} />
              <Row label={t('profile.email')} value={actor?.email || '—'} />
              <Row label={t('member_page.role')} value={t(member.role === 'admin' ? 'team.role_captain' : 'member_page.role_member')} />
              <Row label={t('member_page.joined')} value={new Date(member.joinedAt).toLocaleDateString(bcp47(locale))} last />
            </View>
          </View>
        )}
      </View>
    </PageShell>
  );
}

function Row({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View className={`flex flex-row items-center justify-between gap-3 bg-surface-secondary px-4 py-3 ${last ? '' : 'border-b border-line'}`}>
      <Text className="text-sm text-content-tertiary">{label}</Text>
      <Text className="shrink text-sm text-content" numberOfLines={1}>{value}</Text>
    </View>
  );
}
