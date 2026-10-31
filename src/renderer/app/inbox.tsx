// /inbox — the original redirects to the workspace, whose board holds the "Needs you" column
// (entry module 1435).
import { Redirect } from 'expo-router';

export default function InboxPage() {
  return <Redirect href="/" />;
}
