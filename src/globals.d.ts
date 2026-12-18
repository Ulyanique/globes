import type { DesktopHost } from './app/AppShell';
import type { DesktopHostApi } from './desktop/desktopScene';

declare global {
  interface Window {
    globesHost?: DesktopHost & DesktopHostApi;
    __globes?: Record<string, unknown>;
  }
}

export {};
