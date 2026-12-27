import { useEffect } from 'react';
import { USUAL_COLOUR } from '@shared/brand';

const mix = (colour: string, percent: number, other: string) => `color-mix(in srgb, ${colour} ${percent}%, ${other})`;

/** Gives buttons, links and highlights the organization's colour. Its own blue needs nothing. */
export function useBrand(colour: string | null | undefined): void {
  useEffect(() => {
    if (!colour || colour === USUAL_COLOUR) return;
    const set: Record<string, string> = {
      '--color-primary': colour,
      '--color-primary-dark': mix(colour, 82, 'black'),
      '--color-accent': colour,
      '--color-accent-fill': colour,
      '--color-tint': mix(colour, 11, 'white'),
      '--color-tint-line': mix(colour, 45, 'white'),
      '--color-row': mix(colour, 4, 'white'),
      // Also on the pale version of itself.
      '--text-color-primary': mix(colour, 90, 'black'),
      '--text-color-accent': mix(colour, 90, 'black'),
    };
    const { style } = document.documentElement;
    for (const [name, value] of Object.entries(set)) style.setProperty(name, value);
    return () => Object.keys(set).forEach((name) => style.removeProperty(name));
  }, [colour]);
}
