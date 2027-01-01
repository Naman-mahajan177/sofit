import '@fontsource-variable/geist/index.css';
import './styles.css';

import { createRoot } from 'react-dom/client';

import { App } from './App';

const root = document.documentElement;
addEventListener('keydown', (e) => (e.key === 'Tab' || e.key.startsWith('Arrow')) && (root.dataset.keys = ''), true);
addEventListener('pointerdown', () => delete root.dataset.keys, true);

createRoot(document.getElementById('root')!).render(<App />);
