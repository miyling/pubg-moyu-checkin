import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Toast } from '@heroui/react';
import { I18nProvider } from 'react-aria-components';
import App from './App';
import { ThemeProvider } from './lib/theme';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <I18nProvider locale="zh-CN">
        <Toast.Provider placement="top end" />
        <App />
      </I18nProvider>
    </ThemeProvider>
  </StrictMode>
);
