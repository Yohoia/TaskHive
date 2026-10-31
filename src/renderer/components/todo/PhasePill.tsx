// The phase pill and dot (original PhasePill/PhaseDot, entry module 1095) on lib/phase's colours.
import { Text, View } from 'react-native';
import { PHASE_PILL, phaseColor, phaseDotClass, phaseLabel } from '../../lib/phase';
import { useT } from '../../lib/i18n';
import type { TodoPhase } from '../../../../packages/types/src/todo';

export function PhasePill({ phase, label }: { phase: TodoPhase; label?: string }) {
  const { t } = useT();
  const pill = PHASE_PILL[phaseColor(phase)];
  return (
    <View className={`rounded-full px-1.5 py-px ${pill.bg}`}>
      <Text className={`text-[10px] font-medium ${pill.text}`}>{label ?? phaseLabel(t, phase)}</Text>
    </View>
  );
}

export function PhaseDot({ phase }: { phase: TodoPhase }) {
  return <View className={`h-2 w-2 rounded-full ${phaseDotClass(phase)}`} />;
}
