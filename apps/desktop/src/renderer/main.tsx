import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TooltipProvider } from '@cadflow/ui/components/tooltip';
import { Overlay } from './overlay/Overlay.tsx';
import { Shell } from './shell/Shell.tsx';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('the shell page has no #root element');

// The same page draws the shell's rows in the window, and the palette and screens in the overlay.
const overlay = location.hash === '#overlay';
document.documentElement.dataset.role = overlay ? 'overlay' : 'shell';

createRoot(root).render(
  <StrictMode>
    <TooltipProvider>{overlay ? <Overlay /> : <Shell />}</TooltipProvider>
  </StrictMode>,
);
