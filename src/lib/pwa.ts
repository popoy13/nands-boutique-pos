export function registerPwa() {
  document.querySelectorAll('link[rel="manifest"]').forEach(link => link.remove());

  if (!("serviceWorker" in navigator)) return;

  void (async () => {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map(registration => registration.unregister()));
      if ("caches" in window) {
        const cacheNames = await caches.keys();
        await Promise.all(cacheNames.map(cacheName => caches.delete(cacheName)));
      }
    } catch (error) {
      console.warn("[pwa] failed to remove the previous PWA installation:", error);
    }
  })();
}
