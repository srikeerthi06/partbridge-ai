import "./styles/partbridge-ref-theme.css";
import { RefFactory3DBackground } from './components/three/RefFactory3DBackground';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './styles/partbridge-ref-theme.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <><RefFactory3DBackground /><App /></>
  </StrictMode>
);
