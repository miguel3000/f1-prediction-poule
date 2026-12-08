// Mail errors often quote the address that was refused; logs and screens must not carry it.
export const maskAddresses = (text: string): string => text.replace(/[^\s<>"',;:()]+@[^\s<>"',;:()]+/g, '[address]');

export const maskedError = (error: unknown): string =>
  maskAddresses(error instanceof Error ? error.message : String(error)).slice(0, 500);
