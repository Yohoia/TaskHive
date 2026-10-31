// Transient notices, the shape of the original's toast API (useToast: loading/success/error with
// an optional id to replace a pending toast). Rendered once by components/Toast.tsx.
import { createStore } from './store';

export type ToastKind = 'loading' | 'success' | 'error' | 'info';
export interface Toast { id: string; kind: ToastKind; message: string }

export const toastStore = createStore<Toast[]>([]);
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let counter = 0;

function show(kind: ToastKind, message: string, options: { id?: string } = {}): string {
  const id = options.id ?? `toast-${++counter}`;
  toastStore.set(list => [...list.filter(toast => toast.id !== id), { id, kind, message }]);
  clearTimeout(timers.get(id));
  if (kind !== 'loading') timers.set(id, setTimeout(() => dismiss(id), kind === 'error' ? 6000 : 3000));
  return id;
}

export function dismiss(id: string): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  toastStore.set(list => list.filter(toast => toast.id !== id));
}

export const toast = {
  loading: (message: string, options?: { id?: string }) => show('loading', message, options),
  success: (message: string, options?: { id?: string }) => show('success', message, options),
  error: (message: string, options?: { id?: string }) => show('error', message, options),
  info: (message: string, options?: { id?: string }) => show('info', message, options),
};
