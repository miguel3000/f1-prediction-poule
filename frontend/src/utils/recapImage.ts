// The picture a player can share: 1080x1920, their own nickname and numbers only. Never a group name
// and never anything about another player (decisions.md, "Season wrap-up").

export interface RecapImageData {
  heading: string;
  nickname: string;
  position: string | null; // "P1", or null for a group-only player
  positionNote: string | null; // "of 14 players"
  points: string;
  pointsLabel: string;
  rows: Array<{ value: string; label: string }>;
  awards: string[];
  site: string;
}

const W = 1080;
const H = 1920;
const PAD = 80;
const YELLOW = '#FFD81A';
const BLUE_DARK = '#005277';
const BLACK = '#121012';
const WHITE = '#FFFFFF';

const BRAND = '"Bebas Neue", Arial, sans-serif';
const CONDENSED = '"Big Shoulders Display", Arial, sans-serif';
const BADGE = 'Michroma, "Big Shoulders Display", sans-serif';

// The largest size, up to `size`, at which the text fits the width.
const fit = (ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, family: string, width: number) => {
  let s = size;
  do {
    ctx.font = `${weight} ${s}px ${family}`;
    if (ctx.measureText(text).width <= width) break;
    s -= 4;
  } while (s > 20);
};

const checkers = (ctx: CanvasRenderingContext2D, y: number) => {
  const size = 36;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col * size < W; col++) {
      ctx.fillStyle = (row + col) % 2 ? BLACK : WHITE;
      ctx.fillRect(col * size, y + row * size, size, size);
    }
  }
};

export const drawRecapImage = async (data: RecapImageData): Promise<Blob> => {
  // The canvas does not wait for web fonts; ask for them first or it draws in Arial.
  await Promise.all(
    [`400 100px ${BRAND}`, `900 100px ${CONDENSED}`, `400 100px ${BADGE}`].map((font) =>
      document.fonts.load(font).catch(() => [])
    )
  );

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  const width = W - PAD * 2;
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = BLACK;
  ctx.fillRect(0, 0, W, H);

  // Header block. The heights below add up so that three number rows and two awards still end
  // above the bottom strip.
  ctx.fillStyle = YELLOW;
  ctx.fillRect(0, 0, W, 300);
  ctx.fillStyle = BLACK;
  fit(ctx, 'POULE POSITION', 400, 140, BRAND, width);
  ctx.fillText('POULE POSITION', PAD, 160);
  fit(ctx, data.heading.toUpperCase(), 900, 68, CONDENSED, width);
  ctx.fillText(data.heading.toUpperCase(), PAD, 250);
  checkers(ctx, 300);

  // Who
  ctx.fillStyle = WHITE;
  fit(ctx, data.nickname.toUpperCase(), 900, 110, CONDENSED, width);
  ctx.fillText(data.nickname.toUpperCase(), PAD, 500);

  // Position and points
  let y = 540;
  if (data.position) {
    ctx.fillStyle = YELLOW;
    fit(ctx, data.position, 400, 220, BADGE, width);
    ctx.fillText(data.position, PAD, y + 220);
    if (data.positionNote) {
      ctx.fillStyle = WHITE;
      fit(ctx, data.positionNote, 600, 48, CONDENSED, width);
      ctx.fillText(data.positionNote, PAD, y + 295);
    }
    y += 340;
  }
  ctx.fillStyle = BLUE_DARK;
  ctx.fillRect(0, y, W, 150);
  ctx.fillStyle = YELLOW;
  ctx.font = `400 88px ${BADGE}`;
  ctx.fillText(data.points, PAD, y + 106);
  const after = PAD + ctx.measureText(data.points).width + 32;
  ctx.fillStyle = WHITE;
  fit(ctx, data.pointsLabel.toUpperCase(), 900, 68, CONDENSED, W - after - PAD);
  ctx.fillText(data.pointsLabel.toUpperCase(), after, y + 100);
  y += 180;

  // The other numbers
  for (const row of data.rows) {
    ctx.fillStyle = WHITE;
    fit(ctx, row.value, 900, 76, CONDENSED, width);
    ctx.fillText(row.value, PAD, y + 68);
    ctx.fillStyle = '#AAAAAA';
    fit(ctx, row.label.toUpperCase(), 600, 36, CONDENSED, width);
    ctx.fillText(row.label.toUpperCase(), PAD, y + 112);
    y += 140;
  }

  // One player can hold up to four awards: the bars get thinner so that all of them fit.
  y += 24;
  const bar = Math.min(86, Math.floor(240 / Math.max(data.awards.length, 1)) - 10);
  for (const award of data.awards) {
    ctx.fillStyle = YELLOW;
    ctx.fillRect(PAD, y, width, bar);
    ctx.fillStyle = BLACK;
    fit(ctx, award.toUpperCase(), 900, Math.round(bar * 0.6), CONDENSED, width - 48);
    ctx.fillText(award.toUpperCase(), PAD + 24, y + Math.round(bar * 0.72));
    y += bar + 10;
  }

  checkers(ctx, H - 150);
  ctx.fillStyle = WHITE;
  fit(ctx, data.site, 900, 48, CONDENSED, width);
  ctx.fillText(data.site, PAD, H - 28);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No image'))), 'image/png');
  });
};
