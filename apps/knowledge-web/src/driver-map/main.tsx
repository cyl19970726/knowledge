import React from 'react';
import { createRoot } from 'react-dom/client';
import type { Saved } from './access.ts';
import { Entry } from './Entry.tsx';
import './driver-map.css';

createRoot(document.getElementById('root')!).render(<React.StrictMode><Entry search={location.search} here={location.origin} saved={import.meta.env as Saved} /></React.StrictMode>);
