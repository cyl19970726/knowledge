import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Why } from './library.ts';
import { Lack, None } from './Reader.tsx';

type Props = { /** What it is called on the page. */ what: string; /** When this changes, it is tried again. */ resets: unknown; children: ReactNode };
/** If something inside breaks, only this part of the page goes, and it says so. */
export class Guard extends Component<Props, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidUpdate(before: Props) { if (this.state.broken && before.resets !== this.props.resets) this.setState({ broken: false }); }
  render() {
    if (!this.state.broken) return this.props.children;
    return <div className="dm-broken" role="alert"><p className="dm-kind">{this.props.what}没画出来<button type="button" className="dm-again-read" onClick={() => this.setState({ broken: false })}>再试一次</button></p></div>;
  }
}

/**
 * Shown when the map names a claim or a question that is not here: the lists do not have it yet, or none of them came. Both are read again,
 * the first time without being asked. What stands under it is drawn once that is over, since what comes may be longer.
 */
export function JustChanged({ lack, what, onAgain, children }: { lack: Why | undefined; what: string; onAgain: () => Promise<void>; children?: ReactNode }) {
  const [asking, setAsking] = useState(true), asked = useRef(false);
  const ask = () => { setAsking(true); onAgain().catch(() => {}).finally(() => setAsking(false)); };
  useEffect(() => { if (!asked.current && lack !== 'closed') { asked.current = true; ask(); } }, []);
  if (lack === 'closed') return <><None what={what} />{children}</>;
  return <><p className="dm-kind" role="status">{asking ? lack ? `正在读${what}` : '这条刚变了，正在重读' : <Lack why="failed" what={lack ? what : '这条'} again={ask} />}</p>{!asking && children}</>;
}
