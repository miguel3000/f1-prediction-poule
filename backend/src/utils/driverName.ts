// How two sources' spellings of a driver's name are compared: without capitals and accents
// ("CAMARA" and "Câmara" are one driver).
export const nameKey = (name: string): string =>
  name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toUpperCase().trim();
