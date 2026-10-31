// /account → /settings?tab=account, as the original route (entry module 1246).
import { Redirect } from 'expo-router';

export default function AccountRedirect() {
  return <Redirect href={{ pathname: '/settings', params: { tab: 'account' } }} />;
}
