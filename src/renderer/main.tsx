import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ReviewApp } from './ReviewApp';
import { I18nProvider } from './i18n';
import './styles.css';

const isElectronRenderer = typeof window !== 'undefined' && Boolean(window.vectrail);
const forceReview =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('mode') === 'review';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider>
      {isElectronRenderer && !forceReview ? <App /> : <ReviewApp />}
    </I18nProvider>
  </React.StrictMode>
);
