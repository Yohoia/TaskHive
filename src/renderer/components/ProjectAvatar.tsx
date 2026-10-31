// The project badge (the original's ProjectAvatar, entry module 658): the project icon when it
// has one, else its initial on the colour hashed from the name.
import { Image, Text, View } from 'react-native';
import { projectBadgeColor } from '../../../packages/core/src/avatar';

export function ProjectAvatar({ name, iconUrl, size = 20, rounded = 4 }: { name: string; iconUrl?: string | null; size?: number; rounded?: number }) {
  if (iconUrl) return <Image source={{ uri: iconUrl }} style={{ width: size, height: size, borderRadius: rounded }} resizeMode="cover" />;
  return (
    <View className={`items-center justify-center ${projectBadgeColor(name)}`} style={{ width: size, height: size, borderRadius: rounded }}>
      <Text className="font-bold text-white" style={{ fontSize: Math.round(size * 0.5) }}>{name.charAt(0).toUpperCase()}</Text>
    </View>
  );
}
