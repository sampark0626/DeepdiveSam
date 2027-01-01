import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './web-poc/styles/tokens.css';
import './web-poc/styles/app.css';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
