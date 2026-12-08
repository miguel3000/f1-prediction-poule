import { ReactNode } from 'react';

// One screen of the season recap: a flat colour field with a heading and one thing to read.

export type CardTone = 'yellow' | 'blue' | 'navy' | 'black';

// `strong` is the colour of the large figures. Blue carries black text: white is too faint on it.
export const TONES: Record<CardTone, { card: string; strong: string }> = {
  yellow: { card: 'bg-f1-yellow-500 text-black', strong: 'text-black' },
  blue: { card: 'bg-f1-blue text-black', strong: 'text-black' },
  navy: { card: 'bg-f1-blue-dark text-white', strong: 'text-f1-yellow-500' },
  black: { card: 'bg-f1-neutral-900 text-white', strong: 'text-f1-yellow-500' },
};

const RecapCard = ({ tone, title, children }: { tone: CardTone; title: string; children: ReactNode }) => (
  <section className={`flex flex-col min-h-[30rem] px-5 py-6 sm:px-8 sm:py-8 ${TONES[tone].card}`}>
    <h2 className="font-brand text-3xl sm:text-4xl uppercase tracking-wide leading-none">{title}</h2>
    <div className="flex-1 flex flex-col justify-center gap-5 mt-6 [overflow-wrap:anywhere]">{children}</div>
  </section>
);

export default RecapCard;
