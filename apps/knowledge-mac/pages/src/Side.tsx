// What stands beside the page, as wide as the reader has made it. How a border between two sides is dragged, moved with the keys, put back and remembered is
// the same everywhere in this project, so it is not done again here: AGENTS.md, “Standard workbench layout”. When the web pages go away, that file moves here.
import type { ReactNode, RefObject } from 'react';
import { useResizableWorkbench } from '../../../knowledge-web/src/resizable-workbench.tsx';

/** As wide as it was drawn, until the reader has set it otherwise. */
const DRAWN = 440;
/** With less room than this the two do not go side by side, and it lies over the page. */
const LEAST = 334 * 2 + 14;
export function Side({ box, stage, children }: { box: RefObject<HTMLElement | null>; stage: RefObject<HTMLElement | null>; children: ReactNode }) {
  // The stage is as wide as the two together, for what opens lies over it.
  const wide = stage.current?.clientWidth || 1224, { containerRef, style, separatorProps } = useResizableWorkbench({ id: 'mac-because', defaultRatio: 1 - DRAWN / wide, label: '调右边那栏的宽窄', paneIds: ['page', 'side'] });
  return <div className="sides" ref={containerRef} style={style} data-narrow={wide < LEAST || undefined}>
    <aside className="because" id="side" ref={box} tabIndex={-1} aria-labelledby="because">{children}</aside>
    {wide >= LEAST && <div className="border" {...separatorProps} />}</div>;
}
