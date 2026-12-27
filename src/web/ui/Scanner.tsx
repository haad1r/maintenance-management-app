import { Flashlight, FlashlightOff, ScanLine } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Button, IconButton, Input } from './controls';
import { Dialog } from './overlays';

type Read = (video: HTMLVideoElement) => Promise<string | null>;
interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
interface DetectorClass {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}
const EVERY_MS = 180;
const WIDEST = 800;

/** Uses what the browser has, which also reads barcodes. Elsewhere a small library reads QR codes. */
async function reader(): Promise<{ read: Read; onlyQr: boolean }> {
  const Native = (window as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  const formats = (await Native?.getSupportedFormats().catch(() => [])) ?? [];
  if (Native && formats.includes('qr_code')) {
    const detector = new Native({ formats });
    return { read: async (video) => (await detector.detect(video))[0]?.rawValue || null, onlyQr: false };
  }
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const picture = canvas.getContext('2d', { willReadFrequently: true })!;
  return {
    onlyQr: true,
    read: async (video) => {
      const scale = Math.min(1, WIDEST / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      picture.drawImage(video, 0, 0, canvas.width, canvas.height);
      const { data, width, height } = picture.getImageData(0, 0, canvas.width, canvas.height);
      return jsQR(data, width, height)?.data || null;
    },
  };
}

function whyNot(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError') return 'The camera is not allowed here. Allow it for this website in your browser’s settings, or type the code below.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found. Type the code below.';
  if (name === 'NotReadableError') return 'Another app is using the camera. Close it and try again, or type the code below.';
  return 'The camera could not be started. Type the code below.';
}

/** Shows the camera until it sees a code, which it gives once. A code can always be typed instead. */
export function Scanner({ onCode }: { onCode(code: string): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const found = useRef(onCode);
  found.current = onCode;
  const [problem, setProblem] = useState('');
  const [ready, setReady] = useState(false);
  const [onlyQr, setOnlyQr] = useState(false);
  const [light, setLight] = useState<boolean | null>(null);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stream: MediaStream | undefined;
    const stop = () => {
      over = true;
      clearTimeout(timer);
      for (const t of stream?.getTracks() ?? []) t.stop();
      track.current = null;
    };
    const start = async () => {
      if (!window.isSecureContext) return setProblem('The camera only works when the address of this page starts with https://. Type the code below.');
      if (!navigator.mediaDevices?.getUserMedia) return setProblem('This browser cannot use the camera. Type the code below.');
      try {
        const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
        stream = opened;
        // Closed while the question about the camera was still open.
        if (over) return stop();
        const el = video.current!;
        el.srcObject = opened;
        await el.play();
        track.current = opened.getVideoTracks()[0] ?? null;
        if ((track.current?.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) setLight(false);
        const { read, onlyQr: qr } = await reader();
        if (over) return;
        setOnlyQr(qr);
        setReady(true);
        const look = async () => {
          // A picture that cannot be read is followed by a better one.
          const code = el.videoWidth ? await read(el).catch(() => null) : null;
          if (over) return;
          if (!code?.trim()) return void (timer = setTimeout(() => void look(), EVERY_MS));
          stop();
          navigator.vibrate?.(60);
          found.current(code.trim());
        };
        void look();
      } catch (err) {
        if (!over) setProblem(whyNot(err));
      }
    };
    void start();
    return stop;
  }, []);

  const switchLight = async () => {
    try {
      await track.current?.applyConstraints({ advanced: [{ torch: !light } as MediaTrackConstraintSet] });
      setLight(!light);
    } catch {
      setLight(null);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // This can be inside the form of the record whose code is being filled in.
    e.stopPropagation();
    if (typed.trim()) onCode(typed.trim());
  };
  return (
    <div className="flex flex-col gap-4">
      {problem ? <p role="alert" className="rounded border border-line bg-canvas p-4">{problem}</p> : (
        <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-ink sm:aspect-4/3">
          <video ref={video} muted playsInline aria-label="Camera" className="size-full object-cover" />
          <div aria-hidden className="pointer-events-none absolute inset-[18%] rounded-lg border-4 border-white/80" />
          {light !== null && <IconButton label={light ? 'Turn the light off' : 'Turn the light on'} onClick={() => void switchLight()} className="absolute right-3 bottom-3 bg-white">{light ? <FlashlightOff size={18} aria-hidden /> : <Flashlight size={18} aria-hidden />}</IconButton>}
        </div>
      )}
      {!problem && <p role="status" className="text-center text-muted">{!ready ? 'Starting the camera…' : onlyQr ? 'Hold a QR code inside the frame. This browser cannot read other barcodes, so type those.' : 'Hold a QR code or barcode inside the frame.'}</p>}
      <form onSubmit={submit} className="flex items-end gap-2">
        <div className="min-w-0 flex-1"><Input label="Or type the code" value={typed} onChange={setTyped} maxLength={500} autoComplete="off" autoCapitalize="characters" /></div>
        <Button type="submit" variant="outline" disabled={!typed.trim()}>Use Code</Button>
      </form>
    </div>
  );
}

/** For a field that holds a code. */
export function ScanButton({ onCode }: { onCode(code: string): void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="text" size="sm" icon={<ScanLine size={14} aria-hidden />} onClick={() => setOpen(true)}>Scan</Button>
      {open && (
        <Dialog open onClose={() => setOpen(false)} title="Scan a Code">
          <Scanner onCode={(code) => {
            setOpen(false);
            onCode(code.slice(0, 80));
          }} />
        </Dialog>
      )}
    </>
  );
}
