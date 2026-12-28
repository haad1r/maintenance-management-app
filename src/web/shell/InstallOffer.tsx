import { Share, Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { useInstall } from '../install';
import { Button, IconButton } from '../ui/controls';

const LATER = 'hic-install-later';
const saidLater = () => {
  try {
    return localStorage.getItem(LATER) === '1';
  } catch {
    return false;
  }
};

/** Says how to put the app on the home screen. With always, also where the browser can only be told how, and after Not now. */
export function InstallOffer({ always = false }: { always?: boolean }) {
  const { way, install } = useInstall();
  const [later, setLater] = useState(saidLater);
  if (way === 'installed' || (!always && (later || way === 'menu'))) return null;
  const notNow = () => {
    try {
      localStorage.setItem(LATER, '1');
    } catch {
      // Then it is asked again next time.
    }
    setLater(true);
  };
  // Over every page it is one short line, so it takes little of a small screen. More says it in full.
  if (!always) {
    return (
      <section aria-labelledby="install-title" className="flex shrink-0 items-center gap-2 border-b border-line bg-tint py-1 pr-1 pl-3 text-[13px] leading-tight print:hidden">
        <Smartphone size={16} className="shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 flex-1">
          <span id="install-title" className="font-semibold">Add to Home Screen</span>
          {way === 'apple' && <>: tap Share <Share size={12} className="inline align-[-1px]" aria-label="(the square with an arrow)" />, then Add to Home Screen.</>}
          {way === 'button' && <span className="text-muted"> for a full-screen app.</span>}
        </p>
        {way === 'button' && <Button size="sm" onClick={() => void install()}>Install</Button>}
        <IconButton label="Not now" onClick={notNow}><X size={16} aria-hidden /></IconButton>
      </section>
    );
  }
  return (
    <section aria-labelledby="install-title" className="rounded border border-line bg-white p-4">
      <div className="flex items-start gap-3">
        <Smartphone size={20} className="mt-0.5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 id="install-title" className="font-semibold">Add to Home Screen</h2>
          {way === 'button' && <p className="text-[14px]">It then opens from its own icon, full screen, like an app.</p>}
          {way === 'apple' && (
            <p className="text-[14px]">
              In Safari, tap Share <Share size={14} className="inline align-[-2px]" aria-label="(the square with an arrow)" /> at the bottom, then Add to Home Screen.
              It then opens from its own icon, full screen.
            </p>
          )}
          {way === 'menu' && <p className="text-[14px]">In your browser’s menu, choose Install app or Add to Home screen. On an iPhone, open this page in Safari and use Share.</p>}
          <div className="mt-2 flex gap-2 empty:hidden">
            {way === 'button' && <Button size="sm" onClick={() => void install()}>Install</Button>}
          </div>
        </div>
      </div>
    </section>
  );
}
