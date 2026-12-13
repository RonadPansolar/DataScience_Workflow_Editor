// 다른 모듈보다 먼저 Zod 설정을 정합니다.
import './core/zod-config.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.tsx';
import './styles.css';
import './editors/editors.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root 요소가 없습니다.');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
