// /api-keys → /settings?tab=api-keys, as the original route (entry module 1389).
import { Redirect } from 'expo-router';

export default function ApiKeysRedirect() {
  return <Redirect href={{ pathname: '/settings', params: { tab: 'api-keys' } }} />;
}
