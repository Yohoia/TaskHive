import { Redirect } from 'expo-router';

// The original's /resources/mcp-servers (web-beautified entry module 1565) redirects to Connections.
export default function McpServersPage() {
  return <Redirect href="/resources/connections" />;
}
