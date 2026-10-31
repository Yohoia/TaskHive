// /chat — the original redirects to the workspace, keeping the params (entry module 1390), so
// chief links (/app/chat?team=…&id=…) open the topic there.
import { Redirect, useLocalSearchParams } from 'expo-router';

export default function ChatPage() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: '/', params }} />;
}
