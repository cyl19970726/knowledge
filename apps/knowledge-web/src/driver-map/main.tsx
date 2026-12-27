import React from 'react';
import { createRoot } from 'react-dom/client';
import { demoHome } from './demo.ts';
import { DriverMapHome } from './DriverMapHome.tsx';
import { cachedReads } from './sources.ts';
import './driver-map.css';

// The contract's synthetic demo only. Switch to the map, rounds, claims, questions, read_source and read_page ports once the server has them.
const { data, ...reads } = demoHome();
const later = <Request, Result>(read: (request: Request) => Result) => async (request: Request): Promise<Awaited<Result>> => await read(request);
const served = cachedReads({ readHome: async () => reads.readHome(), readMap: later(reads.readMap), readPage: later(reads.readPage), readSource: later(reads.readSource), listPages: async () => reads.listPages(), listSources: later(reads.listSources) });
createRoot(document.getElementById('root')!).render(<React.StrictMode><DriverMapHome data={data} {...served} /></React.StrictMode>);
