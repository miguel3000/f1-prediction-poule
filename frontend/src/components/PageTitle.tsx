import type { ReactNode } from 'react';

// The title at the top of a page: Bebas Neue (the brand's banner face), yellow. One component so every
// page looks like the same site; the page decides only the margin and alignment (className).
// `md` is for titles inside a state of a page (an invite that is no longer valid) rather than the page itself.
const SIZES = {
  lg: 'text-4xl sm:text-5xl md:text-6xl',
  md: 'text-3xl sm:text-4xl',
};

const PageTitle = ({ children, size = 'lg', className = '' }: { children: ReactNode; size?: keyof typeof SIZES; className?: string }) => (
  <h1 className={`font-brand uppercase tracking-wide leading-[1.05] text-f1-yellow-500 ${SIZES[size]} ${className}`.trim()}>{children}</h1>
);

export default PageTitle;
