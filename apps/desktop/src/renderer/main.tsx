import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('the shell page has no #root element');

createRoot(root).render(
  <StrictMode>
    <main className="h-full bg-background" />
  </StrictMode>,
);
