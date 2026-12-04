import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ToastHost } from '@stockbot/ui/primitives'
import '@stockbot/ui/theme/theme.generated.css'
import './index.css'
import App from './App.tsx'
import { followSystemColorScheme } from './colorScheme'
import { installBrowserTelemetry } from './telemetry/client'

followSystemColorScheme()
installBrowserTelemetry()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastHost />
    <App />
  </StrictMode>,
)
