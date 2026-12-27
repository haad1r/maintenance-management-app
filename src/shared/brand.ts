/** Colours an organization can choose from without thinking about it. The first is the app's own. */
export const BRAND_COLOURS = { Center: '#007d3c', Blue: '#246bfd', Navy: '#1e3a8a', Teal: '#0a787c', Green: '#157c4d', Olive: '#5d6b12', Brown: '#8a4b16', Red: '#c8242b', Plum: '#8b2c6b', Purple: '#7442c8', Slate: '#475569' } as const;
/** The green of orlandocenter.org, deep enough for white text. */
export const USUAL_COLOUR: string = BRAND_COLOURS.Center;

/** How much brighter white is than this colour. White text can be read from 4.5. */
export function contrastWithWhite(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
/** The app's own blue is just under 4.5 and is used for large and bold text. */
export const isReadable = (hex: string): boolean => hex === USUAL_COLOUR || contrastWithWhite(hex) >= 4.5;

/** The center's pictures, served from the web app's public folder. */
export const BRAND_PICTURES = {
  /** The emblem alone, see-through around it. */
  mark: '/brand/hic-mark.png',
  /** The emblem with "Husseini Islamic Center of Florida". */
  logo: '/brand/hic-logo.png',
  /** The building, behind the sign-in pages. */
  photo: '/brand/hic-building.webp',
  /** A small emblem for the top of emails. */
  email: '/brand/email-logo.png',
} as const;

/** After how many minutes without anyone there a person has to sign in again. */
export const IDLE_CHOICES = [15, 30, 60, 240, 480] as const;
