import galleryDl from './gallery-dl.js';
import musicaldown from './musicaldown.js';
import ytdlp from './ytdlp.js';

/**
 * Download provider registry. Each adapter declares the kinds it can serve
 * ('video', 'photo') and whether it supports a URL, so the form, the queue
 * policy checks, and the fallback chain all read the same declaration.
 *
 * Registration order is the fallback order for providers after the preferred one.
 */
export const createProviderRegistry = (adapters) => {
  const byId = new Map();
  for (const adapter of adapters) {
    if (
      !adapter.id ||
      !Array.isArray(adapter.kinds) ||
      typeof adapter.supports !== 'function' ||
      typeof adapter.acquire !== 'function'
    ) {
      throw new Error(`Invalid download provider: ${adapter.id || 'unnamed'}`);
    }
    if (byId.has(adapter.id)) {
      throw new Error(`Duplicate download provider: ${adapter.id}`);
    }
    byId.set(adapter.id, adapter);
  }

  return Object.freeze({
    list(kind) {
      return adapters
        .filter((adapter) => !kind || adapter.kinds.includes(kind))
        .map(({ id, label, kinds }) => ({ id, label, kinds: [...kinds] }));
    },
    forKind(kind) {
      return adapters.filter((adapter) => adapter.kinds.includes(kind));
    },
    supportsKind(id, kind) {
      return byId.get(id)?.kinds.includes(kind) === true;
    },
  });
};

export const defaultProviders = createProviderRegistry([ytdlp, musicaldown, galleryDl]);
