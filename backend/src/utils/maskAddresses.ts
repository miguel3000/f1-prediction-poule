// Mail errors often quote the address that was refused; logs and screens must not carry it.
export const maskAddresses = (text: string): string => text.replace(/[^\s<>"',;:()]+@[^\s<>"',;:()]+/g, '[address]');

export const maskedError = (error: unknown): string =>
  maskAddresses(error instanceof Error ? error.message : String(error)).slice(0, 500);

// Masks every text field of an error in place (message, stack, Postgres' detail), for an error that
// is handed on to a caller who logs it again.
export const maskErrorFields = (error: unknown): void => {
  if (!(error instanceof Error)) return;
  const fields = error as unknown as Record<string, unknown>;
  for (const name of Object.getOwnPropertyNames(error)) {
    const value = fields[name];
    if (typeof value === 'string') fields[name] = maskAddresses(value);
  }
};
