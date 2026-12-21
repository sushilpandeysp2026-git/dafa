import {createRoot} from 'react-dom/client';
import App from './App';
import {FontSizeProvider} from './context/FontSizeContext';
import {ErrorBoundary} from './components/ErrorBoundary';
import {installGlobalTactileFeedback} from './utils/hapticFeedback';
import {installVitePreloadErrorHandler} from './utils/lazyWithRetry';
import './index.css';

installGlobalTactileFeedback();
installVitePreloadErrorHandler();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary sectionLabel="नेपाली कानुनी पोर्टल">
    <FontSizeProvider>
      <App />
    </FontSizeProvider>
  </ErrorBoundary>
);
