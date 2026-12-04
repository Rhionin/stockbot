// Dev-only parity harness (ADR-004): every Mantine usage the shared UI
// replaces, rendered next to its replacement under the real web theme.
// e2e/shared-ui-parity.spec.ts compares each pair's computed styles, size,
// and pixels in both color schemes.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import '../../index.css';
import './parity.css';
import { cssVariablesResolver, theme } from '../../theme';
import { ParityPage } from './ParityPage';

const scheme = new URLSearchParams(window.location.search).get('scheme') === 'dark' ? 'dark' : 'light';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} forceColorScheme={scheme}>
      <ParityPage />
    </MantineProvider>
  </StrictMode>,
);
