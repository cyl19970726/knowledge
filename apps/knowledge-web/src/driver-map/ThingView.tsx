import type { Claim, DriverMap } from '@commerce/knowledge-contracts/v2';
import { useEffect, useRef } from 'react';
import type { OpenSource } from './Evidence.tsx';
import { showPicked } from './focus.ts';
import { lineId } from './layout.ts';
import { daysOf } from './past.ts';
import type { Picked } from './picked.ts';
import { None, Reader } from './Reader.tsx';
import { ClaimDetail, markOf, SentenceRow } from './Sentence.tsx';
import { Sheet } from './Sheet.tsx';
import { useRead } from './sources.ts';
import { claimsOn, nameOf } from './things.ts';
import type { HomeData, Reads, ReadSource } from './types.ts';
import { momentWord } from './words.ts';

type Props = { data: HomeData; map: DriverMap | null; /** The date it is read as of; null is now. */ at: string | null; /** Its id on the map. */ id: string; /** The key of a claim. */ said: string | null; raised: boolean; wide: boolean; back: string;
  readClaims: Reads['readClaims']; readSource: ReadSource; onSay: (said: string) => void; onLower: () => void; onSource: OpenSource; onBack: () => void; onPick: (picked: Picked) => void };

/** Something on the map that has no page: the claims that name it, and the passages of the picked one. It says that there is no page, and is not made to look like one. */
export function ThingView(props: Props) {
  const { data, map, at, id, back, readClaims, onBack } = props, reading = useRead(() => readClaims({ data, asOf: at ?? undefined }), `claims@${at ?? ''}`, data);
  const inForce = reading.state === 'read' ? reading.result : [], claims = claimsOn(data, inForce, id);
  return <Reader {...{ reading, back, onBack }} what="判断" title={nameOf(data, map, inForce, id)} facts={<>
    {at !== null && <p className="dm-then">{momentWord(at, daysOf(data))}以为的</p>}
    <p className="dm-page-facts"><span>{at !== null && '那时'}还没有它的页</span></p>
  </>}>{claims.length > 0 ? <Claims {...{ ...props, claims }} /> : <None what="判断" />}</Reader>;
}
function Claims({ data, map, at, claims, said, raised, wide, readSource, onSay, onLower, onSource, onPick }: Props & { claims: Claim[] }) {
  const picked = claims.find(claim => lineId({ claim }) === said) ?? (wide ? claims[0] : undefined), body = useRef<HTMLDivElement>(null);
  // Arriving from a line on the map, its claim may be further down.
  useEffect(() => { if (said) showPicked(body.current); }, []);
  const panel = picked && <ClaimDetail {...{ data, map, readSource, onSource, onPick }} claim={picked} />;
  return <div className="dm-page-body">
    <div className="dm-paper" ref={body}><ul className="dm-says">{claims.map(claim =>
      <SentenceRow key={lineId({ claim })} {...{ claim }} text={claim.text} now={data.asOf} on={claim === picked} mark={at === null ? markOf(data, { claim }) : null} stale={claim.state === 'needs_review'} onSay={() => onSay(lineId({ claim }))} />)}</ul></div>
    {wide ? <aside className="dm-pane dm-detail" aria-label="这句靠的原文" aria-live="polite">{panel}</aside> : raised && panel && <Sheet key={lineId({ claim: picked })} onClose={onLower}>{panel}</Sheet>}
  </div>;
}
