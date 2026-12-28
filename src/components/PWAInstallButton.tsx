import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showHint, setShowHint] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/15 font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'w-full justify-center px-3 py-2 text-xs'
        }`}
      >
        <Download className="h-3.5 w-3.5" />
        Install App
      </button>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setShowHint((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-[#263649] bg-[#121B26] font-medium text-slate-300 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'w-full justify-center px-3 py-2 text-xs'
        }`}
      >
        <Smartphone className="h-3.5 w-3.5" />
        {compact ? 'Add to Home' : 'Add to Home Screen'}
      </button>

      {showHint && (
        <div
          role="dialog"
          aria-label="Add TrendPulse Chat to Home Screen"
          className={`z-50 w-64 rounded-xl border border-[#2A3B50] bg-[#101720] p-3.5 text-xs text-slate-200 shadow-xl ${
            compact ? 'absolute right-0 top-11' : 'mt-2 w-full'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-white">Install TrendPulse Chat</p>
            <button
              type="button"
              onClick={() => setShowHint(false)}
              aria-label="Close install hint"
              className="rounded p-0.5 text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {isIOS ? (
            <p className="mt-1.5 leading-relaxed text-slate-400">
              Tap <strong className="text-slate-200">Share</strong> in Safari, then pick{' '}
              <strong className="text-emerald-300">Add to Home Screen</strong> for the standalone app.
            </p>
          ) : (
            <p className="mt-1.5 leading-relaxed text-slate-400">
              Open your browser menu (<strong className="text-slate-200">⋮</strong>) and choose{' '}
              <strong className="text-emerald-300">Install app</strong> or{' '}
              <strong className="text-emerald-300">Add to Home Screen</strong>.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function OfflineBanner() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-amber-500/35 bg-amber-950/50 px-4 py-1.5 text-xs font-medium text-amber-200"
    >
      <WifiOff className="h-3.5 w-3.5 text-amber-400" />
      You’re offline — viewing cached app shell. Reconnect to send new prompts.
    </div>
  );
}
