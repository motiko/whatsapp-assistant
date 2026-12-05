import type { SettingsArea } from '../settings';

/** An in-memory stand-in for a `chrome.storage` area, firing its change event like Chrome does. */
export function memoryArea(initial: Record<string, unknown> = {}): SettingsArea {
  const items = new Map(Object.entries(initial));
  const listeners: ((changes: Record<string, { newValue?: unknown }>) => void)[] = [];
  return {
    async get(key) {
      return items.has(key) ? { [key]: structuredClone(items.get(key)) } : {};
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) items.set(key, structuredClone(value));
      const changes = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { newValue: value }]));
      listeners.forEach((listener) => listener(changes));
    },
    async remove(key) {
      if (!items.delete(key)) return;
      listeners.forEach((listener) => listener({ [key]: {} }));
    },
    onChanged: { addListener: (listener) => listeners.push(listener) },
  };
}
