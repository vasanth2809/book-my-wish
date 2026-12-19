import { bookMyShowAdapter } from './bookmyshow';
import { simulatorAdapter } from './simulator';
import type { PlatformAdapter } from './types';

const adapters: PlatformAdapter[] = [simulatorAdapter, bookMyShowAdapter];

export function resolveAdapter(url: URL): PlatformAdapter | null {
  for (const adapter of adapters) {
    if (adapter.matchesUrl(url)) return adapter;
  }
  return null;
}

export { bookMyShowAdapter, simulatorAdapter };
