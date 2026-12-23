import { render } from 'preact';
import '../styles/base.css';
import './asesor.css';
import { App } from './app.tsx';
import { refuseForeignFrame } from '../lib/marco.ts';
import { keepOffline } from '../lib/sin-red.ts';

refuseForeignFrame();

render(<App />, document.getElementById('app')!);
keepOffline();
