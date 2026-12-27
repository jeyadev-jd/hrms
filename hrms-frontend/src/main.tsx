import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { applyLang } from './lib/i18n';

applyLang();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
