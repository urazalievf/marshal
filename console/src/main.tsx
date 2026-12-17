import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';

// Until settings load, follow the system; App then applies the chosen theme, density and text size.
const root = document.documentElement;
let saved: { theme?: string; density?: string; text?: string; hideAmounts?: boolean; hidePrivate?: boolean } = {};
try { saved = JSON.parse(localStorage.getItem('marshal-display') || '{}'); } catch { /* start from the system */ }
root.classList.toggle('dark', saved.theme === 'dark' || (saved.theme !== 'light' && !window.matchMedia('(prefers-color-scheme: light)').matches));
if (saved.density) root.dataset.density = saved.density;
if (saved.text) root.dataset.text = saved.text;
// Hidden first when he asked for it, so nothing private shows for a moment on load.
root.toggleAttribute('data-hide-amounts', saved.hideAmounts === true);
root.toggleAttribute('data-hide-private', saved.hidePrivate === true);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
