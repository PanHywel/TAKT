import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import { App } from './app/App';
import { createAppServices } from './app/services/AppServices';
import './index.css';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('未找到 #root 挂载节点');
}

const root = createRoot(rootElement);

async function bootstrap(): Promise<void> {
  try {
    const services = await createAppServices();
    root.render(
      <StrictMode>
        <BrowserRouter>
          <App services={services} />
        </BrowserRouter>
      </StrictMode>,
    );
  } catch (error) {
    root.render(
      <main className="bootstrap-error">
        <p className="eyebrow">TAKT</p>
        <h1>应用初始化失败</h1>
        <p>{error instanceof Error ? error.message : String(error)}</p>
      </main>,
    );
  }
}

void bootstrap();
