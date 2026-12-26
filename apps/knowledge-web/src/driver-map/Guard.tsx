import { Component, useEffect, useRef, useState, type ReactNode } from 'react';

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

/** Shown when the map names a claim or a question that the lists do not have yet. Both are read again, the first time without being asked. */
export function JustChanged({ onAgain }: { onAgain: () => Promise<void> }) {
  const [asking, setAsking] = useState(true), asked = useRef(false);
  const ask = () => { setAsking(true); onAgain().catch(() => {}).finally(() => setAsking(false)); };
  useEffect(() => { if (!asked.current) { asked.current = true; ask(); } }, []);
  return <p className="dm-kind" role="status">{asking ? '这条刚变了，正在重取' : <>这条没取到<button type="button" className="dm-again-read" onClick={ask}>再取一次</button></>}</p>;
}
