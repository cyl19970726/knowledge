// Where a page stands. It tells the style how much room there is: WebKit measures a container in the pixels of the screen, not in those of the page, once
// the reader has made the letters larger, so the style cannot ask for itself.
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';

/** Narrower than this, everything moves closer together; narrower than that, it goes one below the other. */
const LESS = 1080, LEAST = 760;
export function Stage({ box, busy = false, children }: { box?: RefObject<HTMLElement | null>; busy?: boolean; children?: ReactNode }) {
  const own = useRef<HTMLElement>(null), stage = box ?? own;
  useLayoutEffect(() => {
    const at = stage.current!, measure = () => {
      const { clientWidth: wide, clientHeight: high } = at;
      if (!wide) return;
      at.setAttribute('data-room', wide <= LEAST ? 'least' : wide <= LESS ? 'less' : 'full');
      at.style.setProperty('--wide', `${wide}px`); at.style.setProperty('--high', `${high}px`);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watching = new ResizeObserver(measure);
    watching.observe(at);
    return () => watching.disconnect();
  }, [stage]);
  return <main className="stage" id="page" ref={stage} aria-busy={busy || undefined}>{children}</main>;
}
