import { useEffect, useId, useLayoutEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { useWide } from './Frames';

// Chrome 120+ (and Edge, Firefox): a close request is the Android back gesture or Esc, without touching page history.
type Watcher = { onclose: (() => void) | null; destroy(): void };
const CloseWatcher = (globalThis as { CloseWatcher?: new () => Watcher }).CloseWatcher;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// A popup: a centred dialog on PC, a sheet from the bottom on a phone (as designs 58 and 55).
// It slides (phone) or fades (PC) in. When it closes, a lifeless copy slides or fades out in its place,
// so every way of closing it animates, even when the screen behind removes it straight away.
// Esc, a tap outside, the phone's back gesture or dragging the sheet down closes it;
// focus goes into it and comes back to where it was.
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const wide = useWide();
  const box = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });

  // Once, when it opens: focus, Esc and back gesture. (Not on every render, or focus would jump while typing.)
  useEffect(() => {
    const el = box.current;
    const before = document.activeElement as HTMLElement | null;
    // A phone sheet takes focus itself, so the on-screen keyboard doesn't jump up while it slides in
    const first = el?.classList.contains('sheet') ? el : el?.querySelector<HTMLElement>('input, textarea, button, a[href]');
    first?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    const watcher = CloseWatcher ? new CloseWatcher() : undefined;
    if (watcher) watcher.onclose = () => close.current();
    else document.addEventListener('keydown', onKey);
    return () => { watcher?.destroy(); document.removeEventListener('keydown', onKey); before?.focus({ preventScroll: true }); };
  }, []);

  // When it closes: a copy plays the closing animation where it was, then goes.
  useLayoutEffect(() => {
    const el = box.current, dim = scrim.current;
    return () => {
      if (!el || !dim || still()) return;
      const parent = el.parentNode, after = el.nextSibling, top = el.scrollTop;
      queueMicrotask(() => {
        if (el.isConnected || !parent) return; // not really closed (React checks effects twice in development)
        const [s, b] = [dim, el].map(n => {
          const c = n.cloneNode(true) as HTMLElement;
          c.classList.add('leaving');
          c.removeAttribute('role');
          c.setAttribute('aria-hidden', 'true');
          c.inert = true;
          return c;
        });
        parent.insertBefore(s, after?.parentNode === parent ? after : null);
        parent.insertBefore(b, s.nextSibling);
        b.scrollTop = top;
        const done = () => { s.remove(); b.remove(); };
        b.addEventListener('animationend', done, { once: true });
        setTimeout(done, 500);
      });
    };
  }, []);

  // Phone: drag the sheet down by its handle or title to close it; a short drag springs back.
  const drag = useRef<{ y: number; t: number; dy: number } | null>(null);
  const grab = (e: PointerEvent<HTMLElement>) => {
    const el = box.current;
    if (wide || !el || e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t !== el && !(t.parentElement === el && t.matches('.grab, h2'))) return; // only its own handle or title, not a popup inside it
    drag.current = { y: e.clientY, t: e.timeStamp, dy: 0 };
    el.setPointerCapture(e.pointerId);
    el.style.transition = 'none';
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current, el = box.current;
    if (!d || !el) return;
    d.dy = Math.max(0, e.clientY - d.y);
    el.style.transform = `translateY(${d.dy}px)`;
    if (scrim.current) scrim.current.style.opacity = String(1 - Math.min(1, d.dy / el.offsetHeight));
  };
  const drop = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current, el = box.current;
    drag.current = null;
    if (!d || !el) return;
    const fast = d.dy / Math.max(1, e.timeStamp - d.t) > 0.5; // a flick, in px per ms
    if (d.dy > Math.min(120, el.offsetHeight / 3) || (fast && d.dy > 40)) { close.current(); return; }
    el.style.transition = 'transform .2s cubic-bezier(.2, .8, .2, 1)';
    el.style.transform = '';
    if (scrim.current) { scrim.current.style.transition = 'opacity .2s'; scrim.current.style.opacity = ''; }
  };

  return (
    <>
      <div ref={scrim} className={wide ? 'dialog-scrim' : 'scrim'} onClick={onClose} aria-hidden="true" />
      <section ref={box} tabIndex={-1} className={wide ? 'dialog' : 'sheet'} role="dialog" aria-modal="true" aria-labelledby={titleId}
        onPointerDown={grab} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop}>
        {!wide && <span className="grab" aria-hidden="true" />}
        <h2 id={titleId} style={wide ? { fontSize: 20, fontWeight: 700 } : undefined}>{title}</h2>
        {children}
      </section>
    </>
  );
}

export const Toast = ({ children }: { children: ReactNode }) => (
  <div className="toast float" role="status">{children}</div>
);
