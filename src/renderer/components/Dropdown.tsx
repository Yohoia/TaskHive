import { type ReactNode, useCallback, useId, useLayoutEffect, useRef, useState } from 'react';

const EDGE = 8;
const GAP = 4;
const MAX_HEIGHT = 256;

type TriggerProps = {
  'aria-expanded': boolean;
  'aria-haspopup': 'menu';
  'aria-controls': string | undefined;
  onPress: () => void;
};

export function Dropdown({ disabled, minWidth = 0, trigger, children }: {
  disabled?: boolean;
  minWidth?: number;
  trigger: (props: TriggerProps) => ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  useLayoutEffect(() => {
    if (!open) return;
    if (disabled) { close(); return; }
    const button = anchor.current!;
    const popup = menu.current!;
    const content = list.current!;
    // The browser top layer escapes overflow and stacking contexts while keeping
    // the options inside their dialog in the DOM (including its focus trap).
    popup.showPopover();
    const position = () => {
      const bounds = button.getBoundingClientRect();
      const width = Math.min(Math.max(bounds.width, minWidth), window.innerWidth - 2 * EDGE);
      popup.style.width = `${width}px`;
      popup.style.left = `${Math.max(EDGE, Math.min(bounds.left, window.innerWidth - EDGE - width))}px`;
      const below = Math.max(0, window.innerHeight - EDGE - bounds.bottom - GAP);
      const above = Math.max(0, bounds.top - GAP - EDGE);
      const preferred = Math.min(MAX_HEIGHT, content.offsetHeight + popup.offsetHeight - popup.clientHeight);
      const down = below >= preferred || below >= above;
      popup.style.maxHeight = `${Math.min(MAX_HEIGHT, down ? below : above)}px`;
      popup.style.top = down ? `${bounds.bottom + GAP}px` : 'auto';
      popup.style.bottom = down ? 'auto' : `${window.innerHeight - bounds.top + GAP}px`;
    };
    position();
    const resize = new ResizeObserver(position);
    resize.observe(button);
    resize.observe(content);
    const intersection = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) close(); });
    intersection.observe(button);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !button.contains(event.target) && !popup.contains(event.target)) close();
    };
    const scroll = (event: Event) => {
      if (event.target === document || (event.target instanceof Element && event.target.contains(button))) position();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      // RN Web also listens for Escape on keyup to dismiss the entire dialog.
      if (event.type === 'keyup') {
        button.querySelector<HTMLElement>('[role="button"], button')?.focus({ preventScroll: true });
        close();
      }
    };
    window.addEventListener('resize', position);
    document.addEventListener('scroll', scroll, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    document.addEventListener('keyup', escape, true);
    return () => {
      resize.disconnect();
      intersection.disconnect();
      window.removeEventListener('resize', position);
      document.removeEventListener('scroll', scroll, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('keyup', escape, true);
      if (popup.matches(':popover-open')) popup.hidePopover();
    };
  }, [open, disabled, minWidth, close]);

  return (
    <>
      <div ref={anchor}>{trigger({ 'aria-expanded': open, 'aria-haspopup': 'menu', 'aria-controls': open ? id : undefined, onPress: () => setOpen(value => !value) })}</div>
      {open ? (
        <div ref={menu} id={id} role="menu" popover="manual" style={{ position: 'fixed', inset: 'auto', margin: 0 }}
          className="overflow-y-auto overscroll-contain rounded-md border border-line bg-surface-elevated shadow-lg">
          <div ref={list} className="py-1">{children(close)}</div>
        </div>
      ) : null}
    </>
  );
}
