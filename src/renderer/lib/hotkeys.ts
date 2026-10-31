// Global keyboard shortcuts, following the original keymap module (web-beautified entry module
// 920): one binding table per hotkey id, a matcher that leaves typing fields, open dialogs and
// menus alone, a stack so only the newest "back" handler fires, and the key labels the keymap
// list prints (⌘/⌥ on macOS, Ctrl/Alt elsewhere). The settings page renders `keymapRows()` with
// `KEYMAP_LABEL_KEYS`.
import { useEffect, useRef } from 'react';
import { inDesktopShell } from './bridge';
import type { TKey } from './i18n';

export type HotkeyId =
  | 'search' | 'searchTodos' | 'searchThreads' | 'newTodo' | 'keymap' | 'settings' | 'sidebar'
  | 'artifactPanel' | 'foldMain' | 'prevTopic' | 'nextTopic' | 'syncComputer' | 'completeTodo' | 'back';

interface Binding { key: string; mod?: boolean; alt?: boolean; shift?: boolean; inEditors?: boolean }

const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const SETTINGS_BINDING: Binding = { key: ',', mod: true };

function bindings(id: HotkeyId): Binding[] {
  switch (id) {
    case 'search': return [{ key: 'k', mod: true }];
    case 'searchTodos': return [{ key: 'p', mod: true }];
    case 'searchThreads': return [{ key: 'j', mod: true }];
    case 'syncComputer': return [{ key: 's', mod: true, alt: true }];
    case 'completeTodo': return [{ key: 'enter', mod: true, alt: true }];
    case 'prevTopic': return [{ key: 'arrowup', alt: true }];
    case 'nextTopic': return [{ key: 'arrowdown', alt: true }];
    case 'newTodo': return inDesktopShell() ? [{ key: 'n', mod: true }, { key: 'n' }] : [{ key: 'n' }];
    case 'keymap': return [{ key: '/', mod: true }];
    case 'settings': return inDesktopShell() ? [] : [SETTINGS_BINDING];
    case 'sidebar': return [{ key: 'b', mod: true }];
    case 'artifactPanel': return [{ key: 'b', mod: true, alt: true, inEditors: true }];
    case 'foldMain': return [{ key: 'enter', mod: true, shift: true }];
    case 'back': return isMac() ? [{ key: '[', mod: true }, { key: 'arrowleft', mod: true }] : [{ key: 'arrowleft', alt: true }, { key: '[', mod: true }];
  }
}

function keyGlyph(key: string): string {
  if (key === 'arrowleft') return '←';
  if (key === 'arrowup') return '↑';
  if (key === 'arrowdown') return '↓';
  if (key === 'enter') return 'Enter';
  return key.toUpperCase();
}

function bindingLabel(binding: Binding): string {
  const glyph = keyGlyph(binding.key);
  if (binding.alt) return isMac() ? `${binding.mod ? '⌘' : ''}⌥${glyph}` : `${binding.mod ? 'Ctrl ' : ''}Alt ${glyph}`;
  if (binding.mod) {
    if (binding.shift) return isMac() ? `⌘⇧${glyph}` : `Ctrl Shift ${glyph}`;
    return isMac() ? `⌘${glyph}` : `Ctrl ${glyph}`;
  }
  return glyph;
}

function inTypingField(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest(
    'input, textarea, select, [role="textbox"], [role="combobox"], [role="listbox"], [role="menu"]',
  ));
}

function dialogOpen(): boolean {
  return !!document.querySelector('[aria-modal="true"], [role="dialog"], [role="alertdialog"]');
}

function matches(event: KeyboardEvent, binding: Binding): boolean {
  if (binding.mod && binding.alt) {
    const keyOk = binding.key.length === 1 ? event.code === `Key${binding.key.toUpperCase()}` : event.key.toLowerCase() === binding.key;
    return keyOk && event.altKey && !event.shiftKey
      && (isMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
      && !event.getModifierState('AltGraph')
      && (!!binding.inEditors || !inTypingField(event.target))
      && !dialogOpen()
      && !document.querySelector('[role="menu"], [role="listbox"]');
  }
  if (event.key.toLowerCase() !== binding.key) return false;
  if (event.shiftKey !== !!binding.shift) return false;
  const mod = event.metaKey || event.ctrlKey;
  if (binding.alt) return event.altKey && !mod && !dialogOpen();
  if (event.altKey) return false;
  if (binding.mod) return mod && (binding.key !== 'arrowleft' || !inTypingField(event.target)) && (!binding.shift || !dialogOpen());
  return !mod && !inTypingField(event.target) && !dialogOpen();
}

// Only the most recently mounted "back" handler answers (a page over the workspace wins).
const backStack: { current: (() => void) | null }[] = [];
const CAPTURE_IDS: HotkeyId[] = ['back', 'completeTodo', 'prevTopic', 'nextTopic'];

// `handler` null disables the binding (the original passes null when the shortcut does not apply).
export function useGlobalHotkey(handler: (() => void) | null, id: HotkeyId = 'search'): void {
  const ref = useRef(handler);
  ref.current = handler;
  const enabled = handler !== null;
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    if (id === 'back') backStack.push(ref);
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return;
      if (!bindings(id).some(binding => matches(event, binding))) return;
      if (id === 'back' && (dialogOpen() || backStack[backStack.length - 1] !== ref)) return;
      if ((id === 'prevTopic' || id === 'nextTopic') && document.querySelector('[role="menu"], [role="listbox"]')) return;
      event.preventDefault();
      if (id === 'completeTodo') event.stopPropagation();
      ref.current?.();
    };
    const options = CAPTURE_IDS.includes(id) ? { capture: true } : undefined;
    window.addEventListener('keydown', onKey, options);
    return () => {
      window.removeEventListener('keydown', onKey, options);
      if (id === 'back') backStack.splice(backStack.indexOf(ref), 1);
    };
  }, [enabled, id]);
}

export function hotkeyLabel(id: HotkeyId = 'search'): string | null {
  const binding = bindings(id)[0];
  return binding ? bindingLabel(binding) : null;
}

export function settingsKeysLabel(): string {
  return bindingLabel(SETTINGS_BINDING);
}

export interface KeymapRow { id: HotkeyId | 'newTodoLetter' | 'escape'; keys: string }

// The keymap list, in the original's order (desktop-only rows appear in the desktop shell).
export function keymapRows(): KeymapRow[] {
  const rows: KeymapRow[] = [
    { id: 'search', keys: bindingLabel({ key: 'k', mod: true }) },
    { id: 'searchTodos', keys: bindingLabel(bindings('searchTodos')[0]) },
    { id: 'searchThreads', keys: bindingLabel(bindings('searchThreads')[0]) },
  ];
  if (inDesktopShell()) {
    rows.push({ id: 'newTodo', keys: bindingLabel({ key: 'n', mod: true }) });
    const back = bindings('back')[0];
    if (back) rows.push({ id: 'back', keys: bindingLabel(back) });
  }
  rows.push(
    { id: 'sidebar', keys: bindingLabel({ key: 'b', mod: true }) },
    { id: 'prevTopic', keys: bindingLabel(bindings('prevTopic')[0]) },
    { id: 'nextTopic', keys: bindingLabel(bindings('nextTopic')[0]) },
    { id: 'artifactPanel', keys: bindingLabel(bindings('artifactPanel')[0]) },
    { id: 'foldMain', keys: bindingLabel(bindings('foldMain')[0]) },
    { id: 'newTodoLetter', keys: 'N' },
    { id: 'syncComputer', keys: bindingLabel(bindings('syncComputer')[0]) },
    { id: 'completeTodo', keys: bindingLabel(bindings('completeTodo')[0]) },
    { id: 'settings', keys: bindingLabel(SETTINGS_BINDING) },
    { id: 'keymap', keys: bindingLabel({ key: '/', mod: true }) },
    { id: 'escape', keys: 'Esc' },
  );
  return rows;
}

// Row labels, as the original's keymap list resolves them (module 1232).
export const KEYMAP_LABEL_KEYS: Record<KeymapRow['id'], TKey> = {
  search: 'search.title',
  searchTodos: 'keymap.search_todos',
  searchThreads: 'keymap.search_threads',
  newTodo: 'todos.new_todo',
  newTodoLetter: 'keymap.new_todo_letter',
  keymap: 'keymap.title',
  settings: 'keymap.settings',
  escape: 'keymap.escape',
  back: 'keymap.back',
  sidebar: 'keymap.sidebar',
  artifactPanel: 'keymap.artifact_panel',
  foldMain: 'keymap.fold_main',
  prevTopic: 'keymap.prev_topic',
  nextTopic: 'keymap.next_topic',
  syncComputer: 'keymap.sync_computer',
  completeTodo: 'keymap.complete_todo',
};
