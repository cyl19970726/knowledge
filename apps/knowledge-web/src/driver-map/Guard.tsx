import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { whyOf, type Why } from './library.ts';
import { Again, Lack } from './Reader.tsx';

type Props = { /** What it is called on the page. */ what: string; /** When this changes, it is tried again. */ resets: unknown; children: ReactNode };
/** If something inside breaks, only this part of the page goes, and it says so. */
export class Guard extends Component<Props, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidUpdate(before: Props) { if (this.state.broken && before.resets !== this.props.resets) this.setState({ broken: false }); }
  render() {
    if (!this.state.broken) return this.props.children;
    return <div className="dm-broken" role="alert"><p className="dm-kind">{this.props.what}没画出来<Again name="再试一次" onAgain={() => this.setState({ broken: false })} /></p></div>;
  }
}

/**
 * Shown when the map names a claim or a question that is not here: the lists do not have it yet, or none of them came. Both are read again,
 * the first time without being asked, unless asking could not help. What stands under it is drawn once that is over, since what comes may be longer.
 */
export function JustChanged({ lack, what, onAgain, children }: { lack: Why | undefined; what: string; onAgain: () => Promise<void>; children?: ReactNode }) {
  const hopeless = lack !== undefined && lack !== 'failed', [lost, setLost] = useState<Why | null>(null), why = hopeless ? lack : lost, asked = useRef(false);
  // It may come back without the one that was missing.
  const ask = () => { setLost(null); onAgain().then(() => setLost('failed'), error => setLost(whyOf(error))); };
  useEffect(() => { if (!asked.current && !hopeless) { asked.current = true; ask(); } }, []);
  return <><p className="dm-kind" data-reading={why === null || undefined} role="status">{why !== null ? <Lack {...{ why }} what={lack ? what : '这条'} again={ask} /> : lack ? `正在读${what}` : '这条刚变了，正在重读'}</p>{why !== null && children}</>;
}
