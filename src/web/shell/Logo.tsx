import { BRAND_PICTURES } from '@shared/brand';

/** The organization's own logo, or the center's emblem until one is uploaded. */
export function Logo({ name, src, size = 32 }: { name: string; src: string | null; size?: number }) {
  return src ? (
    <img src={src} alt="" style={{ width: size, height: size }} className="shrink-0 rounded border border-line bg-white object-contain" />
  ) : (
    <img src={BRAND_PICTURES.mark} alt="" title={name} style={{ width: size, height: size }} className="shrink-0 object-contain" />
  );
}
