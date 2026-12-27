import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** On a phone, whatever was tapped slides up from the bottom. */
export function Sheet({ children, label = '点中的', onClose }: { children: ReactNode; label?: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), opener = useRef<Element | null>(null);
  useEffect(() => {
    const element = dialog.current;
    opener.current ??= document.activeElement;
    if (element && !element.open) element.showModal();
    // Taken off the page rather than closed, it leaves the focus nowhere.
    return () => { if (!document.activeElement || document.activeElement === document.body) (opener.current as HTMLElement | null)?.focus(); };
  }, []);
  return <dialog ref={dialog} className="dm-sheet" aria-label={label} onClose={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <div className="dm-sheet-foot"><button type="button" className="dm-icon dm-close" aria-label="收起" onClick={onClose}><X size={20} /></button></div>
    <div className="dm-detail">{children}</div>
  </dialog>;
}
