// AgentAvatar (original entry module 1083): what to draw comes from packages/core avatarSource —
// an uploaded image, a generated face in the team's avatar style (seeded by the actor id, on its
// plate colour), a person's initial, or the empty placeholder face. The original draws generated
// faces with DiceBear; that renderer is not bundled locally, so a generated face shows its plate
// colour with the actor's initial instead (the plate is the original's own loading state).
import { Image, Text, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import { avatarInitial, avatarSource, AVATAR_SIZE_PX, type AvatarActor, type AvatarSize } from '../../../../packages/core/src/avatar';
import { useStore } from '../../lib/store';
import { teamsStore } from '../../lib/stores';

export function AgentAvatar({ actor, size = 'md', px, styleOverride }: {
  actor: AvatarActor | null; size?: AvatarSize; px?: number; styleOverride?: string;
}) {
  const { teams, teamId } = useStore(teamsStore);
  const teamStyle = teams.find(team => team.id === teamId)?.avatarStyle;
  const box = px ?? AVATAR_SIZE_PX[size];
  const source = avatarSource(actor, styleOverride, teamStyle);
  const round = { width: box, height: box, borderRadius: box / 2 };

  if (source.kind === 'image') return <Image source={{ uri: source.url }} style={round} resizeMode="cover" />;
  if (source.kind === 'generated') {
    return (
      <View style={[round, { backgroundColor: source.plate }]} className="items-center justify-center" accessibilityLabel={source.styleId}>
        {actor ? <Text style={{ fontSize: Math.round(box * 0.4), color: '#27272a' }} className="font-semibold">{avatarInitial(actor)}</Text> : null}
      </View>
    );
  }
  if (source.kind === 'initial') {
    return (
      <View style={round} className="items-center justify-center bg-surface-tertiary">
        <Text style={{ fontSize: Math.round(box * 0.4) }} className="font-semibold text-content">{source.letter}</Text>
      </View>
    );
  }
  return (
    <View style={round} className="items-center justify-center border border-dashed border-line-strong">
      <Svg width={box * 0.7} height={box * 0.7} viewBox="0 0 24 24" fill="none" stroke="#52525b" strokeWidth={2.5} strokeLinecap="round">
        <Circle cx="7" cy="9" r="3" fill="#52525b" stroke="none" />
        <Circle cx="17" cy="9" r="3" fill="#52525b" stroke="none" />
        <Line x1="7.5" y1="17" x2="16.5" y2="17" />
      </Svg>
    </View>
  );
}
