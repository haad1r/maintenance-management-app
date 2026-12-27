import type { ReactNode } from 'react';
import { useBrand } from '../../brand';
import { Logo } from '../../shell/Logo';

export const cardClass = 'flex flex-col gap-6 rounded-lg border border-line bg-white p-4 sm:p-6';

/** The frame of the pages that people open from a link, often on a phone, without signing in. */
export const PublicPage = ({ children }: { children: ReactNode }) => (
  // Smaller text makes iPhones zoom in on a field.
  <main className="relative h-full overflow-x-hidden overflow-y-auto bg-tint max-sm:[&_input]:text-base max-sm:[&_textarea]:text-base"><div className="mx-auto flex w-full max-w-[592px] flex-col gap-6 px-4 py-6 sm:py-10">{children}</div></main>
);

export const PublicOwner = ({ name, logo, colour }: { name: string; colour: string | null; /** Where its logo is, if it has one. */ logo: string | null }) => {
  useBrand(colour);
  return <p className="flex items-center gap-3 font-semibold"><Logo name={name} src={logo} size={40} />{name}</p>;
};
