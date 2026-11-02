// Extracted contract: original types/index.ts:2297–2340. Delivery fields are local extensions.
export const WATCH_WAKE_EVENTS = ['gate', 'done', 'merged', 'closed'] as const;
export type WatchWakeEvent = typeof WATCH_WAKE_EVENTS[number];
export const todoWatchId = (userId: string, todoId: string): string => `${userId}:${todoId}`;
