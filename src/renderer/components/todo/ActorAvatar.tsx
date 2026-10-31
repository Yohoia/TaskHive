// Actor faces on todo pages: the shared AgentAvatar (team avatar style aware) at the small sizes
// these pages use.
import type { AvatarSize } from '../../../../packages/core/src/avatar';
import type { Actor } from '../../lib/stores';
import { AgentAvatar } from '../team/AgentAvatar';

export function ActorAvatar({ actor, size = 'xs' }: { actor: Actor | null | undefined; size?: AvatarSize }) {
  return <AgentAvatar actor={actor ?? null} size={size} />;
}
