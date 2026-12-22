import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import '@fontsource-variable/dm-sans/opsz.css';
import '@fontsource/noto-sans-devanagari/600.css';
import './styles/saakh.css';
import { SessionProvider } from './lib/session';
import App from './App';
import { watchForUpdates } from './lib/update';

// Android: closing the on-screen keyboard (Back, or its hide key) leaves the field focused, so the bottom tabs,
// hidden while you type, would stay hidden. When the page grows back to full height, let go of the field.
if (matchMedia('(pointer: coarse)').matches) {
  let tall = innerHeight, typing = false;
  addEventListener('resize', () => {
    tall = Math.max(tall, innerHeight);
    const open = innerHeight < tall * 0.75;
    if (typing && !open) (document.activeElement as HTMLElement | null)?.blur();
    typing = open;
  });
  screen.orientation?.addEventListener('change', () => { tall = 0; typing = false; });
}

// A tab left open across a new deploy asks for screen files that are gone (a blank page): load the new site once.
// Failing again within 10 seconds is a real fault, so it is not reloaded in a loop.
addEventListener('vite:preloadError', e => {
  let last = 0;
  try { last = Number(sessionStorage.getItem('saakh-reloaded') ?? 0); sessionStorage.setItem('saakh-reloaded', String(Date.now())); } catch { return; }
  if (Date.now() - last < 10_000) return;
  e.preventDefault();
  location.reload();
});

watchForUpdates();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <App />
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);
