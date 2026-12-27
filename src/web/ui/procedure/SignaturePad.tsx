import { useEffect, useRef, useState } from 'react';
import type { FileRef } from '@shared/contracts/common';
import { messageOf } from '../../api';
import { Button, Input } from '../controls';
import { uploadFile } from '../pickers/upload';

const WIDTH = 600;
const HEIGHT = 160;

/** Drawn with a finger, pen or mouse, or typed by those who cannot. */
export function SignaturePad({ label, onSigned, onPicture }: { label: string; onSigned?(file: FileRef): void; /** Takes the picture itself, for those who are not signed in and cannot save files. */ onPicture?(dataUrl: string): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [typed, setTyped] = useState('');
  const [signed, setSigned] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const leaving = useRef(new AbortController());
  useEffect(() => {
    leaving.current = new AbortController();
    return () => leaving.current.abort();
  }, []);

  const brush = () => canvas.current!.getContext('2d')!;
  const at = (e: React.PointerEvent): [number, number] => {
    const { left, top, width, height } = canvas.current!.getBoundingClientRect();
    return [((e.clientX - left) / width) * WIDTH, ((e.clientY - top) / height) * HEIGHT];
  };
  const clear = () => {
    brush().clearRect(0, 0, WIDTH, HEIGHT);
    setSigned(false);
    setTyped('');
  };
  const write = (name: string) => {
    const pen = brush();
    pen.clearRect(0, 0, WIDTH, HEIGHT);
    pen.font = 'italic 48px Georgia, serif';
    pen.fillText(name, 24, 100, WIDTH - 48);
    setTyped(name);
    setSigned(!!name.trim());
  };
  const save = async () => {
    if (onPicture) return onPicture(canvas.current!.toDataURL('image/png'));
    setPending(true);
    setError('');
    try {
      const image = await new Promise<Blob | null>((done) => canvas.current!.toBlob(done, 'image/png'));
      onSigned?.(await uploadFile(new File([image!], 'signature.png', { type: 'image/png' }), () => {}, leaving.current.signal));
    } catch (err) {
      if (leaving.current.signal.aborted) return;
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <canvas ref={canvas} width={WIDTH} height={HEIGHT} role="img" aria-label={`Draw here: ${label}`} className="w-full touch-none rounded border border-dashed border-accent bg-white"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          if (typed) clear();
          drawing.current = true;
          const pen = brush();
          pen.lineWidth = 3;
          pen.lineCap = 'round';
          pen.beginPath();
          pen.moveTo(...at(e));
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const pen = brush();
          pen.lineTo(...at(e));
          pen.stroke();
          setSigned(true);
        }}
        onPointerUp={() => (drawing.current = false)}
        onPointerCancel={() => (drawing.current = false)} />
      <div className="flex items-end gap-2">
        <div className="flex-1"><Input label="Or type your name" maxLength={100} value={typed} onChange={write} /></div>
        <Button variant="text" disabled={!signed || pending} onClick={clear}>Clear</Button>
        <Button variant="outline" disabled={!signed} pending={pending} onClick={() => void save()}>Save Signature</Button>
      </div>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  );
}
