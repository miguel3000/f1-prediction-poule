import { createMailTransporter, unsubscribeOptions } from './mailTransport';
import dotenv from 'dotenv';
import { maskedError } from '../utils/maskAddresses';
import { NewsletterContent } from '../newsletters/types';
import { EmailLang, normalizeLang, et } from './emailI18n';
import { CIRCUITS } from '../data/circuits';
import type { SessionKey } from './weekendSchedule';
import { circuitFactsText, dayKeyOf, dayLongOf, shortWhenOf, timeOf, weekdayShort } from './racePreviewFormat';

dotenv.config();

// HTML escape function to prevent XSS in email templates
const escapeHtml = (text: string): string => {
  const htmlEscapes: { [key: string]: string } = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };
  return text.replace(/[&<>"']/g, char => htmlEscapes[char]);
};

// Bold, HTML-safe snippet to drop into a translated sentence's {placeholder}.
const bold = (text: string): string => `<strong>${escapeHtml(text)}</strong>`;

// "To" with the player's nickname as display name, so their mail app shows
// "Roelonso" rather than the bare address. Nickname is player-written: line breaks
// and control characters are stripped (header injection), and nodemailer quotes or
// encodes the rest. Falls back to the plain address if nothing usable is left.
const recipient = (nickname: string, email: string): string | { name: string; address: string } => {
  const name = (nickname ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 60);
  return name ? { name, address: email } : email;
};

export const transporter = createMailTransporter({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT) || 587,
  secure: process.env.SMTP_SECURE === 'true', // false = STARTTLS on 587, true = implicit TLS on 465
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// Brand colors — exact hex from the logo artwork (frontend/src/assets/poule-position-logo.svg)
const BRAND_NAVY = '#005277';
const BRAND_BLUE = '#2596C7';
const BRAND_YELLOW = '#FFD81A';

// Gmail's own automatic dark-mode recoloring (especially the Android app,
// via Android WebView's system-level "force dark") darkens bright inline
// background colors it judges "too light" — it does this by algorithmically
// adjusting computed CSS colors post-render, which meta color-scheme and
// data-ogsc/data-ogsb style overrides both failed to stop in a live test:
// our blue (#2596C7, medium luminance) survived, our yellow (#FFD81A, very
// high luminance) got muddied to olive regardless. Force-dark does NOT
// touch raster images though, so the fix for a high-luminance color like
// our brand yellow is a background IMAGE (emailYellowBg below) instead of a
// CSS color — bgcolor/background-color stay too, as the fallback for
// clients that block images.
const EMAIL_YELLOW_BG_URL = `${process.env.FRONTEND_URL}/email-yellow-bg.png`;

const emailDarkModeOverrides = `
  <style>
    .op-blue-bg { background-color: ${BRAND_BLUE} !important; }
    [data-ogsc] .op-blue-bg, [data-ogsb] .op-blue-bg { background-color: ${BRAND_BLUE} !important; }
    .op-black-text { color: #000000 !important; }
    [data-ogsc] .op-black-text, [data-ogsb] .op-black-text { color: #000000 !important; }
    .op-white-text { color: #ffffff !important; }
    [data-ogsc] .op-white-text, [data-ogsb] .op-white-text { color: #ffffff !important; }
  </style>
`;

// Logo header + thin yellow accent bar, reused at the top of every email.
// The image is hosted on the live site rather than embedded, since most mail
// clients strip data: URIs and inline SVG from HTML email.
//
// The ?v= query string is a deliberate cache-buster: Cloudflare edge-caches
// this asset (respecting its own Cache-Control) including response headers,
// so a bare-URL cache entry created before a header fix (e.g. the
// Cross-Origin-Resource-Policy change) keeps serving the stale headers on
// revalidation. Bump this whenever a header or the image itself changes.
const emailHeader = `
  <div style="text-align: center; padding: 24px 0 16px;">
    <img src="${process.env.FRONTEND_URL}/logo-email.png?v=2" alt="Poule Position" width="180" style="display: block; margin: 0 auto; max-width: 180px; height: auto;" />
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom: 24px;">
    <tr>
      <td height="4" bgcolor="${BRAND_YELLOW}" background="${EMAIL_YELLOW_BG_URL}" style="background-color: ${BRAND_YELLOW}; background-image: url('${EMAIL_YELLOW_BG_URL}'); line-height: 4px; font-size: 4px;">&nbsp;</td>
    </tr>
  </table>
`;

// Flat full-width color bar with bold uppercase text — the same blocky
// "signage" language as the site's homepage banners, adapted to what HTML
// email actually renders reliably (no CSS transforms/skew, most clients —
// Outlook included — only trust solid background colors on plain block
// elements). Yellow/black by default, matching the site's own primary CTA
// color (.btn-f1-primary); pass a url to make the whole bar a clickable link.
//
// Yellow bars use the background-image trick (see EMAIL_YELLOW_BG_URL
// above) since force-dark otherwise darkens them; blue bars use the
// data-ogsc/data-ogsb class override, which was enough for blue alone.
const emailBanner = (label: string, opts?: { url?: string; bg?: string; color?: string }) => {
  const bg = opts?.bg ?? BRAND_YELLOW;
  const color = opts?.color ?? '#000000';
  const isYellow = bg === BRAND_YELLOW;
  const bgClass = isYellow ? '' : bg === BRAND_BLUE ? 'op-blue-bg' : '';
  const bgImageAttrs = isYellow
    ? `background="${EMAIL_YELLOW_BG_URL}" style="background-color: ${bg}; background-image: url('${EMAIL_YELLOW_BG_URL}'); padding: 14px 24px;"`
    : `style="background-color: ${bg} !important; padding: 14px 24px;"`;
  const textClass = color === '#000000' ? 'op-black-text' : color === '#ffffff' ? 'op-white-text' : '';
  const text = `
    <p class="${textClass}" style="margin: 0; color: ${color} !important; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; font-size: 18px;">
      ${escapeHtml(label)}
    </p>
  `;
  const content = opts?.url
    ? `<a href="${opts.url}" style="display: block; text-decoration: none;">${text}</a>`
    : text;

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom: 24px;">
      <tr>
        <td bgcolor="${bg}" class="${bgClass}" ${bgImageAttrs}>
          ${content}
        </td>
      </tr>
    </table>
  `;
};

// Default sign-off for every email that goes to a player: two empty lines
// under the message, "Kimi", one more empty line, then the small logo with
// the site address. Empty lines are non-breaking-space paragraphs because mail
// clients collapse truly empty elements. The logo is the hosted PNG (see
// emailHeader) at signature size, and links to the site along with the address.
const SIGNATURE_URL = 'https://www.pouleposition.nl';
const emailSignature = () => `
  <div style="margin-top: 8px; font-size: 14px; color: #222222;">
    <p style="margin: 0; line-height: 1.5;">&nbsp;</p>
    <p style="margin: 0; line-height: 1.5;">&nbsp;</p>
    <p style="margin: 0; line-height: 1.5;">Kimi.</p>
    <p style="margin: 0; line-height: 1.5;">&nbsp;</p>
    <a href="${SIGNATURE_URL}" style="text-decoration: none;">
      <img src="${process.env.FRONTEND_URL}/logo-email.png?v=2" alt="Poule Position" width="56" style="display: block; width: 56px; max-width: 56px; height: auto; border: 0;" />
    </a>
    <p style="margin: 4px 0 0; line-height: 1.5;">
      <a href="${SIGNATURE_URL}" style="color: ${BRAND_NAVY}; text-decoration: none;">www.pouleposition.nl</a>
    </p>
  </div>
`;

// Footer line below the signature. Only announcement/broadcast mail gets one:
// a one-click unsubscribe link. Transactional emails (prediction confirmations,
// password reset) have none, since opting out of those would break the game.
const emailFooter = (unsubscribeUrl?: string, lang: EmailLang = 'en') =>
  unsubscribeUrl
    ? `
  <p style="color: #666; font-size: 12px; margin-top: 30px;">
    <a href="${unsubscribeUrl}" style="color: #999;">${et(lang, 'common.unsubscribe')}</a>
  </p>
`
    : '';

// ---- Spoiler protection for the result emails ------------------------------------------------
// Email apps cannot run scripts, and what they can do differs a lot (Can I email, 2019-2024):
// blur (CSS filter) works in Apple Mail, Samsung Email and Thunderbird but not in Gmail, Outlook or
// Yahoo, and the tap-to-reveal checkbox trick (:checked) in Apple Mail, Samsung Email, Yahoo and
// Thunderbird but not in Gmail or most Outlooks. So nothing here depends on blur:
//  - the results are in a block that is hidden with an INLINE display:none, so an app that ignores
//    or strips the <style> still shows nothing;
//  - what the reader sees by default is a placeholder of grey bars, never the real data, so it
//    looks blurred in every app;
//  - apps that support :checked get a "tap to reveal" button that shows the real block;
//  - everyone also gets a button to the site, which is the only way in apps without :checked.
// The real block comes last in the HTML, after a hidden preheader, because inbox previews can
// read text that is hidden with display:none.
const spoilerCss = `
  <style>
    .sp-toggle:not(:checked) ~ .sp-show { display: block !important; }
    .sp-toggle:checked ~ .sp-hide { display: block !important; }
    .sp-toggle:checked ~ .sp-content { display: block !important; }
    .sp-toggle:checked ~ .sp-decoy { display: none !important; }
  </style>
`;

// Hidden line at the very top that becomes the inbox preview text, followed by padding that
// pushes anything after it out of the preview.
const spoilerPreheader = (lang: EmailLang) => `
  <div style="display: none; font-size: 1px; line-height: 1px; max-height: 0; max-width: 0; opacity: 0; overflow: hidden; mso-hide: all;">
    ${et(lang, 'spoiler.preheader')}${'&zwnj;&nbsp;'.repeat(80)}
  </div>
`;

const spoilerButtonStyle = (bg: string, color: string) =>
  `display: none; background-color: ${bg}; color: ${color}; padding: 14px 16px; text-align: center; font-weight: 800; font-size: 14px; text-transform: uppercase; letter-spacing: 1px; cursor: pointer; margin: 0 0 8px;`;

// Grey bars standing in for the table, so the email looks "blurred" without containing any result.
const spoilerDecoy = () => {
  const widths = [62, 48, 70, 40, 56];
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 12px;">
      ${widths
        .map(
          (w, i) => `
        <tr>
          <td bgcolor="${i % 2 === 0 ? '#ececf0' : '#f4f4f7'}" style="background-color: ${i % 2 === 0 ? '#ececf0' : '#f4f4f7'}; padding: 12px 14px;">
            <table role="presentation" width="${w}%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#d2d2d9" style="background-color: #d2d2d9; height: 12px; line-height: 12px; font-size: 12px;">&nbsp;</td></tr></table>
          </td>
        </tr>`
        )
        .join('')}
    </table>
  `;
};

const spoilerSection = (innerHtml: string, lang: EmailLang) => `
  <div style="margin: 20px 0;">
    <input type="checkbox" id="sp" class="sp-toggle" style="display: none;" />
    <div class="sp-decoy">
      ${emailBanner(et(lang, 'spoiler.banner'), { bg: BRAND_NAVY, color: '#ffffff' })}
      <p style="line-height: 1.5; color: #444;">${et(lang, 'spoiler.note')}</p>
      ${spoilerDecoy()}
    </div>
    <label for="sp" class="sp-show" style="${spoilerButtonStyle(BRAND_YELLOW, '#000000')}">${et(lang, 'spoiler.reveal')}</label>
    <label for="sp" class="sp-hide" style="${spoilerButtonStyle(BRAND_NAVY, '#ffffff')}">${et(lang, 'spoiler.hide')}</label>
    <div class="sp-content" style="display: none;">${innerHtml}</div>
    ${emailBanner(et(lang, 'spoiler.open'), { url: `${process.env.FRONTEND_URL}/predictions`, bg: BRAND_NAVY, color: '#ffffff' })}
  </div>
`;

// Full HTML document wrapper — the templates previously shipped as a bare
// <div>, with no <head> at all, so there was nowhere to declare color-scheme.
// Gmail (particularly the Android app) will auto-recolor an email it decides
// needs dark-mode treatment when the email doesn't say otherwise; declaring
// "light" here tells it this email is already themed and shouldn't be
// reinterpreted.
// Pass signature: false for mails that go to the admin rather than a player,
// and footer for anything that belongs below the signature.
const emailDocument = (
  bodyHtml: string,
  lang: EmailLang = 'en',
  opts: { signature?: boolean; footer?: string; spoiler?: boolean } = {}
) => `
  <!DOCTYPE html>
  <html lang="${lang}" style="margin: 0; padding: 0;">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <meta name="color-scheme" content="light" />
      <meta name="supported-color-schemes" content="light" />
      <title>Poule Position</title>
      ${emailDarkModeOverrides}
      ${opts.spoiler ? spoilerCss : ''}
    </head>
    <body style="margin: 0; padding: 0; background-color: #ffffff;">
      ${opts.spoiler ? spoilerPreheader(lang) : ''}
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        ${bodyHtml}
        ${opts.signature === false ? '' : emailSignature()}
        ${opts.footer ?? ''}
      </div>
    </body>
  </html>
`;

export interface PredictionPickForEmail {
  driverName: string;
  team?: string;
}

export const sendPredictionConfirmation = async (
  email: string,
  nickname: string,
  raceName: string,
  predictions: PredictionPickForEmail[],
  dnfPickName?: string | null,
  language?: string | null
) => {
  const lang = normalizeLang(language);
  const rows: UserPredictionResult[] = predictions.map((p, i) => ({
    predictedPosition: i + 1,
    driverName: p.driverName,
    team: p.team,
    actualPosition: undefined,
    pointsEarned: 0,
    hasBonus: false,
  }));

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'predConfirm.subject', { race: raceName }),
    html: emailDocument(`
      ${emailHeader}
      <h2 style="color: ${BRAND_NAVY};">${et(lang, 'predConfirm.title')}</h2>
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p>${et(lang, 'predConfirm.intro', { race: bold(raceName) })}</p>
      ${emailPredictionRows(rows, lang)}
      ${dnfPickName ? `<p>${et(lang, 'predConfirm.dnf', { name: bold(dnfPickName) })}</p>` : ''}
      <p style="margin-top: 20px;">
        ${et(lang, 'predConfirm.update')}
      </p>
      <p style="color: #666; font-size: 12px; margin-top: 30px;">
        ${et(lang, 'common.goodLuck')}
      </p>
    `, lang),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Prediction confirmation email sent to:', nickname, `[${lang}]`);
  } catch (error) {
    console.error('Error sending prediction confirmation to', nickname, ':', maskedError(error));
  }
};

export interface RaceResultForEmail {
  position: number;
  driverName: string;
  points: number;
}

export interface UserPredictionResult {
  predictedPosition: number;
  driverName: string;
  team?: string;
  // undefined (not just null) means "not scored yet" — the confirmation
  // email lists picks before the race, with no actual/points column at all.
  actualPosition?: number | null;
  pointsEarned: number;
  hasBonus: boolean;
}

// The MyPredictions page's alternating blue/navy row list, ported to email —
// bulletproof table markup (bgcolor + style, same reasoning as the broadcast
// banners) since this is a stack of colored rows, not one bar. Blue/navy are
// both medium-to-low luminance, so unlike the broadcast yellow they don't
// need the background-image workaround — confirmed live during that fix.
const emailPredictionRows = (rows: UserPredictionResult[], lang: EmailLang = 'en') => {
  const hasResults = rows.some((r) => r.actualPosition !== undefined);

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 16px 0;">
      ${rows
        .map((r, i) => {
          const bg = i % 2 === 0 ? BRAND_BLUE : BRAND_NAVY;
          const resultCell = hasResults
            ? `
              <td bgcolor="${bg}" align="right" style="background-color: ${bg}; padding: 10px 14px 10px 8px; white-space: nowrap; vertical-align: top;">
                <div style="color: rgba(255,255,255,0.8); font-size: 12px;">${r.actualPosition ? `&rarr; P${r.actualPosition}` : `&rarr; ${et(lang, 'common.dnf')}`}</div>
                <div style="font-weight: 800; font-size: 14px; color: ${r.pointsEarned > 0 ? BRAND_YELLOW : 'rgba(255,255,255,0.6)'};">
                  ${r.pointsEarned > 0 ? `+${r.pointsEarned}${r.hasBonus ? ' &#9733;' : ''}` : '0'}
                </div>
              </td>
            `
            : '';
          return `
            <tr>
              <td bgcolor="${bg}" width="32" style="background-color: ${bg}; padding: 10px 0 10px 14px; color: rgba(255,255,255,0.8); font-weight: 800; font-size: 14px; vertical-align: top;">P${r.predictedPosition}</td>
              <td bgcolor="${bg}" style="background-color: ${bg}; padding: 10px 8px;">
                <div style="color: #ffffff; font-weight: 700; font-size: 14px;">${escapeHtml(r.driverName)}</div>
                ${r.team ? `<div style="color: rgba(255,255,255,0.7); font-size: 11px;">${escapeHtml(r.team)}</div>` : ''}
              </td>
              ${resultCell}
            </tr>
          `;
        })
        .join('')}
    </table>
  `;
};

export const sendProvisionalResults = async (
  email: string,
  nickname: string,
  raceName: string,
  raceResults: RaceResultForEmail[],
  userPrediction: UserPredictionResult[],
  totalPoints: number,
  language?: string | null
) => {
  const lang = normalizeLang(language);
  const top10Results = raceResults.slice(0, 10);

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'provisional.subject', { race: raceName }),
    html: emailDocument(`
      ${emailHeader}
      <h2 style="color: ${BRAND_NAVY};">${et(lang, 'provisional.title')}</h2>
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p>${et(lang, 'provisional.intro', { race: bold(raceName) })}</p>

      ${spoilerSection(`
      <h3 style="color: #333; margin-top: 20px;">${et(lang, 'provisional.top10')}</h3>
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
        <tr style="background-color: ${BRAND_NAVY}; color: white;">
          <th style="padding: 8px; text-align: left;">${et(lang, 'provisional.pos')}</th>
          <th style="padding: 8px; text-align: left;">${et(lang, 'provisional.driver')}</th>
          <th style="padding: 8px; text-align: right;">${et(lang, 'provisional.points')}</th>
        </tr>
        ${top10Results.map((r, i) => `
          <tr style="background-color: ${i % 2 === 0 ? '#f9f9f9' : '#fff'};">
            <td style="padding: 8px;">${r.position}</td>
            <td style="padding: 8px;">${escapeHtml(r.driverName)}</td>
            <td style="padding: 8px; text-align: right;">${r.points}</td>
          </tr>
        `).join('')}
      </table>

      <h3 style="color: #333;">${et(lang, 'provisional.yourResults')}</h3>
      ${emailPredictionRows(userPrediction, lang)}

      <div style="background-color: ${BRAND_BLUE}; color: white; padding: 15px; text-align: center;">
        <strong>${et(lang, 'provisional.total', { points: totalPoints })}</strong>
      </div>
      `, lang)}

      <p style="color: #666; font-size: 12px; margin-top: 30px;">
        ${et(lang, 'provisional.note')}
      </p>
    `, lang, { spoiler: true }),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Provisional results email sent to:', nickname, `[${lang}]`);
  } catch (error) {
    console.error('Error sending provisional results email to', nickname, ':', maskedError(error));
  }
};

export const sendFinalResults = async (
  email: string,
  nickname: string,
  raceName: string,
  totalPoints: number,
  hasChanges: boolean,
  previousPoints?: number,
  userPrediction?: UserPredictionResult[],
  language?: string | null
) => {
  const lang = normalizeLang(language);
  const changesSection = hasChanges && previousPoints !== undefined
    ? `
      <div style="background-color: #fff3cd; border: 1px solid #ffc107; padding: 15px; border-radius: 5px; margin-bottom: 20px;">
        <strong>${et(lang, 'final.updatedTitle')}</strong><br>
        ${et(lang, 'final.updatedText')}<br>
        ${et(lang, 'final.updatedChange', { previous: previousPoints, final: totalPoints })}
      </div>
    `
    : '';

  const predictionTable = userPrediction && userPrediction.length > 0
    ? `
      <h3 style="color: #333;">${et(lang, 'final.yourResults')}</h3>
      ${emailPredictionRows(userPrediction, lang)}
    `
    : '';

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'final.subject', { race: raceName }),
    html: emailDocument(`
      ${emailHeader}
      <h2 style="color: ${BRAND_NAVY};">${et(lang, 'final.title')}</h2>
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p>${et(lang, 'final.intro', { race: bold(raceName) })}</p>

      ${spoilerSection(`
      ${changesSection}

      ${predictionTable}

      <div style="background-color: ${BRAND_BLUE}; color: white; padding: 15px; text-align: center;">
        <strong>${et(lang, 'final.total', { points: totalPoints })}</strong>
      </div>
      `, lang)}

      ${emailBanner(et(lang, 'common.viewLeaderboard'), { url: `${process.env.FRONTEND_URL}/leaderboard`, bg: BRAND_NAVY, color: '#ffffff' })}

      <p style="color: #666; font-size: 12px; margin-top: 30px;">
        ${et(lang, 'common.seeYou')}
      </p>
    `, lang, { spoiler: true }),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Final results email sent to:', nickname, `[${lang}]`);
  } catch (error) {
    console.error('Error sending final results email to', nickname, ':', maskedError(error));
  }
};

export const sendRaceReminder = async (
  email: string,
  nickname: string,
  raceName: string,
  raceDate: Date,
  language?: string | null
) => {
  const lang = normalizeLang(language);
  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'raceReminder.subject', { race: raceName }),
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        ${emailHeader}
        <h2 style="color: ${BRAND_NAVY};">${et(lang, 'raceReminder.title')}</h2>
        <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
        <p>${et(lang, 'raceReminder.text', { race: bold(raceName), date: lang === 'nl' ? raceDate.toLocaleDateString('nl-NL') : raceDate.toLocaleDateString() })}</p>
        <p>${et(lang, 'raceReminder.dont')}</p>
        <a href="${process.env.FRONTEND_URL}"
           style="display: inline-block; background-color: ${BRAND_NAVY}; color: white;
                  padding: 12px 24px; text-decoration: none; border-radius: 5px;
                  margin: 20px 0;">
          ${et(lang, 'common.submitPrediction')}
        </a>
        <p style="color: #666; font-size: 12px; margin-top: 30px;">
          ${et(lang, 'common.goodLuck')}
        </p>
        ${emailSignature()}
      </div>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Race reminder email sent to:', nickname, `[${lang}]`);
  } catch (error) {
    console.error('Error sending race reminder to', nickname, ':', maskedError(error));
  }
};

// Sent 1 hour before lights out to anyone who hasn't submitted a prediction
// yet for the upcoming race/sprint — last chance before it auto-locks. willCopy
// says whether an earlier prediction of this season will be copied in then.
export const sendMissedPredictionReminder = async (
  email: string,
  nickname: string,
  raceName: string,
  isSprint: boolean,
  willCopy: boolean,
  language?: string | null,
  needsChampion = false // the champion pick is open and missing: it comes before any race prediction
) => {
  const lang = normalizeLang(language);
  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'missed.subject', { race: raceName }),
    html: emailDocument(`
      ${emailHeader}
      ${emailBanner(et(lang, 'missed.banner'), { bg: BRAND_YELLOW })}
      <h2 style="color: ${BRAND_NAVY};">${et(lang, 'missed.title')}</h2>
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p>
        ${et(lang, isSprint ? 'missed.bodySprint' : 'missed.bodyRace', { race: bold(raceName) })}
      </p>
      ${needsChampion ? `<p><strong>${et(lang, 'missed.champion')}</strong></p>` : ''}
      <p>
        ${et(lang, willCopy ? 'missed.fallback' : 'missed.nothingToCopy')}
      </p>
      ${emailBanner(et(lang, 'common.submitPrediction'), { url: process.env.FRONTEND_URL!, bg: BRAND_NAVY, color: '#ffffff' })}
      <p style="color: #666; font-size: 12px; margin-top: 30px;">
        ${et(lang, 'common.goodLuck')}
      </p>
    `, lang),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Missed-prediction reminder email sent to:', nickname, `[${lang}]`);
  } catch (error) {
    console.error('Error sending missed-prediction reminder to', nickname, ':', maskedError(error));
  }
};

// Tells a player their prediction was reset because a driver in it is not racing, and asks them to
// predict again. Returns whether the mail went out, so the admin sees a failure instead of nothing.
export const sendPredictionResetNotice = async (
  email: string,
  nickname: string,
  raceName: string,
  isSprint: boolean,
  driverName: string,
  standInName: string | null,
  language?: string | null
): Promise<boolean> => {
  const lang = normalizeLang(language);
  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'predReset.subject', { race: raceName.replace(/[\r\n]+/g, ' ') }),
    html: emailDocument(`
      ${emailHeader}
      ${emailBanner(et(lang, 'predReset.banner'), { bg: BRAND_YELLOW })}
      <h2 style="color: ${BRAND_NAVY};">${et(lang, 'predReset.title')}</h2>
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p>
        ${et(lang, isSprint ? 'predReset.bodySprint' : 'predReset.bodyRace', { driver: bold(driverName), race: bold(raceName) })}
        ${standInName ? et(lang, 'predReset.standIn', { standIn: bold(standInName) }) : ''}
      </p>
      <p>
        ${et(lang, 'predReset.ask')}
      </p>
      ${emailBanner(et(lang, 'common.submitPrediction'), { url: process.env.FRONTEND_URL!, bg: BRAND_NAVY, color: '#ffffff' })}
      <p style="color: #666; font-size: 12px; margin-top: 30px;">
        ${et(lang, 'common.goodLuck')}
      </p>
    `, lang),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Prediction reset notice sent to:', nickname, `[${lang}]`);
    return true;
  } catch (error) {
    console.error('Error sending prediction reset notice to', nickname, ':', maskedError(error));
    return false;
  }
};

// Password reset link. Transactional, so no unsubscribe link. Deliberately
// never logs the URL — it contains the reset token.
export const sendPasswordReset = async (email: string, nickname: string, resetUrl: string, language?: string | null) => {
  const lang = normalizeLang(language);
  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'reset.subject'),
    html: emailDocument(`
      ${emailHeader}
      ${emailBanner(et(lang, 'reset.banner'), { url: resetUrl, bg: BRAND_NAVY, color: '#ffffff' })}
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p>
        ${et(lang, 'reset.intro')}
      </p>
      <p style="color: #666; font-size: 12px; word-break: break-all;">
        ${et(lang, 'reset.fallback')}<br />
        <a href="${escapeHtml(resetUrl)}" style="color: #666;">${escapeHtml(resetUrl)}</a>
      </p>
      <p>${et(lang, 'reset.ignore')}</p>
    `, lang),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Password reset email sent to:', nickname, `[${lang}]`);
  } catch (error) {
    console.error('Error sending password reset email to', nickname, ':', maskedError(error));
  }
};

// Sent right after copyMissingPredictions.ts auto-fills a no-show's prediction
// with their last race's picks, so they know it happened and what got entered
// on their behalf (rather than finding out silently from the results email).
export const sendAutoFillNotice = async (
  email: string,
  nickname: string,
  raceName: string,
  predictions: PredictionPickForEmail[],
  language?: string | null
) => {
  const lang = normalizeLang(language);
  const rows: UserPredictionResult[] = predictions.map((p, i) => ({
    predictedPosition: i + 1,
    driverName: p.driverName,
    team: p.team,
    actualPosition: undefined,
    pointsEarned: 0,
    hasBonus: false,
  }));

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'autofill.subject', { race: raceName }),
    html: emailDocument(`
      ${emailHeader}
      ${emailBanner(et(lang, 'autofill.banner'), { bg: BRAND_YELLOW })}
      <h2 style="color: ${BRAND_NAVY};">${et(lang, 'autofill.title')}</h2>
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p>
        ${et(lang, 'autofill.intro', { race: bold(raceName) })}
      </p>
      ${emailPredictionRows(rows, lang)}
      <p style="margin-top: 20px;">
        ${et(lang, 'autofill.nothing')}
      </p>
      <p style="color: #666; font-size: 12px; margin-top: 30px;">
        ${et(lang, 'common.goodLuck')}
      </p>
    `, lang),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Auto-fill notice email sent to:', nickname, `[${lang}]`);
  } catch (error) {
    console.error('Error sending auto-fill notice to', nickname, ':', maskedError(error));
  }
};

// Send "The results are in!" email after final results are processed
export const sendResultsAreInEmail = async (
  email: string,
  nickname: string,
  raceName: string,
  language?: string | null
) => {
  const lang = normalizeLang(language);
  const leaderboardUrl = `${process.env.FRONTEND_URL}/leaderboard`;

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'resultsIn.subject', { race: raceName }),
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        ${emailHeader}
        <h2 style="color: ${BRAND_NAVY};">${et(lang, 'resultsIn.title')}</h2>
        <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
        <p>${et(lang, 'resultsIn.text', { race: bold(raceName) })}</p>
        <p>${et(lang, 'resultsIn.check')}</p>
        <a href="${leaderboardUrl}"
           style="display: inline-block; background-color: ${BRAND_NAVY}; color: white;
                  padding: 12px 24px; text-decoration: none; border-radius: 5px;
                  margin: 20px 0;">
          ${et(lang, 'common.viewLeaderboard')}
        </a>
        <p style="color: #666; font-size: 12px; margin-top: 30px;">
          ${et(lang, 'common.seeYou')}
        </p>
        ${emailSignature()}
      </div>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Results-are-in email sent to:', nickname, `[${lang}]`);
  } catch (error) {
    console.error('Error sending results-are-in email to', nickname, ':', maskedError(error));
  }
};

export interface PersonalPredictionPosition {
  position: number;
  driverName: string;
  team?: string;
}

export const sendPersonalRaceResults = async (
  email: string,
  nickname: string,
  raceName: string,
  raceType: string,
  predictions: PersonalPredictionPosition[],
  actuals: PersonalPredictionPosition[],
  pointsEarned: number,
  totalSeasonPoints: number,
  language?: string | null
): Promise<boolean> => {
  const lang = normalizeLang(language);
  const isSprint = raceType === 'sprint';
  const accentColor = isSprint ? BRAND_BLUE : BRAND_NAVY;

  const mainPointsMap: { [key: number]: number } = { 1:25, 2:18, 3:15, 4:12, 5:10, 6:8, 7:6, 8:4, 9:2, 10:1 };
  const sprintPointsMap: { [key: number]: number } = { 1:8, 2:7, 3:6, 4:5, 5:4, 6:3, 7:2, 8:1 };
  const pointsMap = isSprint ? sprintPointsMap : mainPointsMap;

  // Build a map: driverName -> actual position (for quick lookup)
  const actualPosByName = new Map<string, number>(actuals.map(a => [a.driverName, a.position]));

  const predictionRows: UserPredictionResult[] = predictions.map((pred) => {
    const actualPos = actualPosByName.get(pred.driverName) ?? null;
    const diff = actualPos !== null ? Math.abs(pred.position - actualPos) : null;
    const basePoints = pointsMap[pred.position] || 0;
    const pointsEarnedForRow = diff === 0 ? basePoints : diff === 1 ? Math.round(basePoints * 0.5) : 0;

    return {
      predictedPosition: pred.position,
      driverName: pred.driverName,
      team: pred.team,
      actualPosition: actualPos,
      pointsEarned: pointsEarnedForRow,
      hasBonus: diff === 1,
    };
  });

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, isSprint ? 'personal.subjectSprint' : 'personal.subjectRace', { race: raceName }),
    html: emailDocument(`
      ${emailHeader}
      <h2 style="color:${accentColor};">${et(lang, isSprint ? 'personal.titleSprint' : 'personal.titleRace')}</h2>
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p>${et(lang, 'personal.intro', { race: bold(raceName) })}</p>

      ${spoilerSection(`
      ${emailPredictionRows(predictionRows, lang)}

      <p style="font-size:12px;color:#555;margin-bottom:20px;">${et(lang, 'personal.legend')}</p>

      <div style="background-color:${accentColor};color:white;padding:15px;text-align:center;margin-bottom:16px;">
        <strong>${et(lang, 'personal.earned', { points: pointsEarned })}</strong>
      </div>

      <div style="background-color:#333;color:white;padding:12px;text-align:center;margin-bottom:24px;">
        ${et(lang, 'personal.season', { points: `<strong>${totalSeasonPoints}</strong>` })}
      </div>
      `, lang)}

      ${emailBanner(et(lang, 'common.viewLeaderboard'), { url: `${process.env.FRONTEND_URL}/leaderboard`, bg: BRAND_NAVY, color: '#ffffff' })}

      <p style="color:#666;font-size:12px;margin-top:30px;">${et(lang, 'common.seeYou')}</p>
    `, lang, { spoiler: true }),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Personal race results email sent to:', nickname, `[${lang}]`);
    return true;
  } catch (error) {
    console.error('Error sending personal race results email to', nickname, ':', maskedError(error));
    return false;
  }
};

// Send broadcast message to a user
export const sendBroadcastEmail = async (
  email: string,
  nickname: string,
  subject: string,
  message: string,
  unsubscribeUrl?: string,
  language?: string | null
) => {
  const lang = normalizeLang(language);
  // Convert newlines to <br> for HTML
  const htmlMessage = escapeHtml(message).replace(/\n/g, '<br>');

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'broadcast.subject', { subject }),
    html: emailDocument(`
      ${emailHeader}
      ${emailBanner(subject, { bg: BRAND_BLUE, color: '#ffffff' })}
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <div style="background-color: #f5f5f5; padding: 20px; margin: 20px 0;">
        ${htmlMessage}
      </div>
      ${emailBanner(et(lang, 'common.visit'), { url: process.env.FRONTEND_URL! })}
    `, lang, { footer: emailFooter(unsubscribeUrl, lang) }),
    ...unsubscribeOptions(unsubscribeUrl),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Broadcast email sent to:', nickname, `[${lang}]`);
    return true;
  } catch (error) {
    console.error('Error sending broadcast email to', nickname, ':', maskedError(error));
    return false;
  }
};

// A newsletter in the player's language: banner, one call-out right under the intro so it is read
// first (with a button that opens an email to Kimi), then short sections of "title + one sentence" items. Content: src/newsletters/.
export const renderNewsletter = (
  content: NewsletterContent,
  nickname: string,
  language?: string | null,
  unsubscribeUrl?: string
) => {
  const lang = normalizeLang(language);
  const mailto = `mailto:kimi@pouleposition.nl?subject=${encodeURIComponent(content.callout.mailSubject)}`;

  const item = (i: { title: string; text: string }) => `
    <div style="border-left: 4px solid ${BRAND_YELLOW}; padding: 2px 0 2px 12px; margin: 0 0 14px;">
      <p style="margin: 0; line-height: 1.5;"><strong style="color: ${BRAND_NAVY};">${escapeHtml(i.title)}</strong><br>${escapeHtml(i.text)}</p>
    </div>`;

  const section = (sec: { title: string; items: Array<{ title: string; text: string }> }) => `
    <h3 style="color: ${BRAND_NAVY}; margin: 28px 0 12px; font-size: 18px; text-transform: uppercase; letter-spacing: 0.05em;">${escapeHtml(sec.title)}</h3>
    ${sec.items.map(item).join('')}`;

  return {
    from: process.env.EMAIL_FROM,
    subject: et(lang, 'broadcast.subject', { subject: content.subject }).replace(/[\r\n]+/g, ' ').slice(0, 200),
    html: emailDocument(
      `
      ${emailHeader}
      ${emailBanner(content.banner, { bg: BRAND_YELLOW })}
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p style="line-height: 1.5;">${escapeHtml(content.intro)}</p>

      <div style="margin-top: 24px;">
        ${emailBanner(content.callout.title, { bg: BRAND_NAVY, color: '#ffffff' })}
        <div style="background-color: #f5f5f5; padding: 16px 20px; margin: -8px 0 20px;">
          ${content.callout.paragraphs.map((p) => `<p style="margin: 0 0 10px; line-height: 1.5;">${escapeHtml(p)}</p>`).join('')}
        </div>
        ${emailBanner(content.callout.button, { url: mailto, bg: BRAND_YELLOW })}
      </div>

      ${content.sections.map(section).join('')}

      <p style="line-height: 1.5;">${escapeHtml(content.closing)}</p>
      ${emailBanner(et(lang, 'common.visit'), { url: process.env.FRONTEND_URL!, bg: BRAND_BLUE, color: '#ffffff' })}
    `,
      lang,
      { footer: emailFooter(unsubscribeUrl, lang) }
    ),
  };
};

export const sendNewsletterEmail = async (
  email: string,
  nickname: string,
  language: string | null | undefined,
  newsletter: Record<EmailLang, NewsletterContent>,
  unsubscribeUrl?: string
): Promise<boolean> => {
  const lang = normalizeLang(language);
  const mail = renderNewsletter(newsletter[lang], nickname, lang, unsubscribeUrl);
  try {
    await transporter.sendMail({ ...mail, to: recipient(nickname, email), ...unsubscribeOptions(unsubscribeUrl) });
    console.log('Newsletter sent to:', nickname, `[${lang}]`);
    return true;
  } catch (error) {
    console.error('Error sending newsletter to', nickname, ':', maskedError(error));
    return false;
  }
};

// ---- Thursday race weekend preview ------------------------------------------------------------
// One mail per race weekend: when everything starts (Dutch time), which of your predictions are
// still missing, and the circuit with its layout and lap length in km and miles. The session times
// come from the official calendar, so a sprint weekend has other rows without any special case.
export interface RacePreviewData {
  raceName: string;
  circuitId: string;
  circuitName: string;
  locality: string;
  country: string;
  sessions: Array<{ key: SessionKey; startsAt: Date }>;
  // What this player can still predict this weekend: the champions (opening weekend), the sprint (only on
  // sprint weekends) and the race
  predictions: Array<{ kind: 'champion' | 'sprint' | 'race'; saved: boolean }>;
  lockMinutes: number;
}

// Yellow with the background-image trick, so Gmail's forced dark mode cannot turn it olive (see EMAIL_YELLOW_BG_URL)
const yellowCell = (style: string) =>
  `bgcolor="${BRAND_YELLOW}" background="${EMAIL_YELLOW_BG_URL}" style="background-color: ${BRAND_YELLOW}; background-image: url('${EMAIL_YELLOW_BG_URL}'); ${style}"`;

const MAP_VERSION = 2; // bump when the circuit images are redrawn (Cloudflare caches them); 2 = the square tiles
const CHECKERS_VERSION = 2; // the same for email-checkers.png; 2 = 33 squares, both ends the same

// A number and its unit stay on one line
const noBreak = (text: string): string => escapeHtml(text).replace(/ /g, '&nbsp;');

// The mail leads with the answer: a yellow banner, a checkered flag strip, then the start time of the
// race as the hero. Your prediction status and the button come right under it, then the rest of the
// weekend as a plain list and the circuit. The signature and footer sit inside the padded part (so
// they line up with the text above), which is why this mail calls emailDocument with signature: false.
export const renderRacePreview = (
  data: RacePreviewData,
  nickname: string,
  language?: string | null,
  unsubscribeUrl?: string
) => {
  const lang = normalizeLang(language);
  const race = data.sessions.find((x) => x.key === 'race');
  const label = (key: SessionKey) => et(lang, `racePreview.${key}` as const);
  const font = 'font-family: Arial, sans-serif;';

  // The banner, the checkered flag strip and the hero. Dark blue is a plain cell colour (like the schedule rows
  // of the other mails); yellow goes through yellowCell so forced dark mode cannot turn it olive.
  const hero = race
    ? `
      <tr>
        <td bgcolor="${BRAND_NAVY}" style="background-color: ${BRAND_NAVY}; padding: 26px 22px 30px; ${font}">
          <div style="color: ${BRAND_YELLOW}; font-size: 13px; font-weight: 800; letter-spacing: 0.16em; text-transform: uppercase;">${escapeHtml(et(lang, 'racePreview.lightsOut'))}</div>
          <div class="op-white-text" style="color: #ffffff !important; font-size: 80px; line-height: 1; font-weight: 900; letter-spacing: -0.02em; padding: 6px 0 10px;">${timeOf(race.startsAt)}</div>
          <div class="op-white-text" style="color: #ffffff !important; font-size: 17px;">${escapeHtml(dayLongOf(race.startsAt, lang))} &middot; ${escapeHtml(et(lang, 'racePreview.dutchTime'))}</div>
        </td>
      </tr>`
    : '';
  const top = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td ${yellowCell(`padding: 10px 22px; ${font}`)} class="op-black-text">
          <span class="op-black-text" style="color: #000000 !important; font-size: 12px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase;">${escapeHtml(et(lang, 'racePreview.banner', { race: data.raceName }))}</span>
        </td>
      </tr>
      <tr>
        <td bgcolor="${BRAND_NAVY}" style="background-color: ${BRAND_NAVY}; line-height: 0; font-size: 0;">
          <img src="${process.env.FRONTEND_URL}/email-checkers.png?v=${CHECKERS_VERSION}" width="600" alt="" style="display: block; width: 100%; max-width: 100%; height: auto; border: 0;" />
        </td>
      </tr>${hero}
    </table>`;

  // Yellow = still to do, white on dark blue = done (the same chips as on the site)
  const chips = data.predictions
    .map((p) => {
      const key = `racePreview.${p.kind}${p.saved ? 'Saved' : 'Todo'}` as const;
      const style = `padding: 6px 10px; font-weight: 800; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; ${font}`;
      const cell = p.saved
        ? `bgcolor="${BRAND_NAVY}" style="background-color: ${BRAND_NAVY}; color: #ffffff; ${style}"`
        : yellowCell(`color: #000000; ${style}`);
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 6px;"><tr><td ${cell}>${escapeHtml(et(lang, key))}</td></tr></table>`;
    })
    .join('');

  // The rest of the weekend (the race itself is the hero), the weekday only on the first row of each Dutch calendar day
  const days = new Map<string, Array<{ key: SessionKey; startsAt: Date }>>();
  for (const session of data.sessions.filter((x) => x.key !== 'race')) {
    const day = dayKeyOf(session.startsAt);
    days.set(day, [...(days.get(day) ?? []), session]);
  }
  const rowStyle = `border-top: 1px solid #e3e3e3; padding: 9px 0; color: #222222; ${font}`;
  const rows = [...days.values()]
    .flatMap((items) =>
      items.map(
        (item, i) => `
        <tr>
          <td width="46" style="${rowStyle} font-size: 14px;">${i === 0 ? `<strong style="color: ${BRAND_NAVY}; text-transform: uppercase; letter-spacing: 0.04em;">${escapeHtml(weekdayShort(item.startsAt, lang))}</strong>` : '&nbsp;'}</td>
          <td width="56" style="${rowStyle} font-size: 15px;"><strong>${timeOf(item.startsAt)}</strong></td>
          <td style="${rowStyle} font-size: 15px;">${escapeHtml(label(item.key))}</td>
        </tr>`
      )
    )
    .join('');

  // The layout as a thumbnail with the facts next to it, only for circuits we have both for
  const facts = CIRCUITS[data.circuitId];
  const text = facts ? circuitFactsText(facts, lang) : null;
  const circuit = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        ${
          text
            ? `<td width="116" valign="top"><img src="${process.env.FRONTEND_URL}/circuits/${encodeURIComponent(data.circuitId)}.png?v=${MAP_VERSION}" width="116" height="116" alt="${escapeHtml(et(lang, 'racePreview.mapAlt', { circuit: data.circuitName }))}" style="display: block; width: 116px; height: 116px; border: 0;" /></td>`
            : ''
        }
        <td valign="top" style="${text ? 'padding-left: 16px; ' : ''}font-size: 14px; line-height: 1.5; color: #222222; ${font}">
          <strong style="color: ${BRAND_NAVY}; text-transform: uppercase; letter-spacing: 0.05em;">${escapeHtml(et(lang, 'racePreview.circuit'))}</strong><br>
          ${escapeHtml(data.circuitName)}<br>
          <span style="color: #555555;">${escapeHtml([data.locality, data.country].filter(Boolean).join(', '))}</span>${
            text
              ? `<br>${et(lang, 'racePreview.lapFacts', { km: noBreak(text.lapKm), mi: noBreak(text.lapMi) })}<br><span style="color: #555555;">${et(lang, 'racePreview.raceFacts', { laps: text.laps, km: noBreak(text.distanceKm), mi: noBreak(text.distanceMi) })}</span>`
              : ''
          }
        </td>
      </tr>
    </table>`;

  const short = race ? shortWhenOf(race.startsAt, lang) : '';
  const subject = et(lang, 'racePreview.subject', { race: data.raceName, when: short })
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 200);

  const body = `
    <p style="margin: 0 0 14px; font-size: 16px;">${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
    <p style="margin: 0 0 18px; line-height: 1.5; font-size: 15px;">${escapeHtml(et(lang, 'racePreview.intro'))}</p>
    <div style="margin: 0 0 10px;">${chips}</div>
    ${emailBanner(et(lang, 'racePreview.cta'), { url: process.env.FRONTEND_URL!, bg: BRAND_BLUE, color: '#ffffff' })}
    <p style="line-height: 1.5; font-size: 14px; color: #222222; margin: -8px 0 24px;">${escapeHtml(et(lang, 'racePreview.close', { n: data.lockMinutes }))}</p>
    <p style="margin: 0 0 4px; color: ${BRAND_NAVY}; font-size: 12px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase;">${escapeHtml(et(lang, 'racePreview.alsoThisWeekend'))}</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
    <p style="margin: 16px 0 24px; line-height: 1.5; font-size: 14px; color: #555555;">${escapeHtml(et(lang, 'racePreview.localTimes'))}</p>
    ${circuit}
    ${emailSignature()}
    ${emailFooter(unsubscribeUrl, lang)}`;

  return {
    from: process.env.EMAIL_FROM,
    subject,
    html: emailDocument(
      `${top}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding: 22px 22px 26px; ${font}">${body}</td></tr></table>`,
      lang,
      { signature: false }
    ),
  };
};

export const sendRacePreviewEmail = async (
  email: string,
  nickname: string,
  language: string | null | undefined,
  data: RacePreviewData,
  unsubscribeUrl?: string
): Promise<boolean> => {
  const mail = renderRacePreview(data, nickname, language, unsubscribeUrl);
  try {
    await transporter.sendMail({ ...mail, to: recipient(nickname, email), ...unsubscribeOptions(unsubscribeUrl) });
    console.log('Race weekend preview sent to:', nickname, `[${normalizeLang(language)}]`);
    return true;
  } catch (error) {
    console.error('Error sending race weekend preview to', nickname, ':', maskedError(error));
    return false;
  }
};

// ---- End of season recap ----------------------------------------------------------------------
// The short version of a player's season with one button to the full recap page. No numbers in the
// subject. Not spoiler-wrapped: it sums up a season, not a race someone may still want to watch.
export interface SeasonRecapMailData {
  season: number;
  rank: number | null; // null: plays only in groups, so no main-poule position
  players: number;
  points: number;
  exact: number;
  winners: number;
}

export const renderSeasonRecap = (
  data: SeasonRecapMailData,
  nickname: string,
  language?: string | null,
  unsubscribeUrl?: string
) => {
  const lang = normalizeLang(language);
  const say = (key: Parameters<typeof et>[1], vars?: Record<string, string>) => escapeHtml(et(lang, key, vars));
  const season = String(data.season);

  const place =
    data.rank === null
      ? ''
      : `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 4px;">
      <tr>
        <td bgcolor="${BRAND_NAVY}" style="background-color: ${BRAND_NAVY}; padding: 22px; font-family: Arial, sans-serif;">
          <div style="color: ${BRAND_YELLOW}; font-size: 13px; font-weight: 800; letter-spacing: 0.16em; text-transform: uppercase;">${say('seasonRecap.finished')}</div>
          <div class="op-white-text" style="color: #ffffff !important; font-size: 72px; line-height: 1; font-weight: 900; padding: 6px 0 8px;">P${data.rank}</div>
          <div class="op-white-text" style="color: #ffffff !important; font-size: 17px;">${say('seasonRecap.of', { players: String(data.players) })}</div>
        </td>
      </tr>
    </table>`;

  // A yellow number box with its name beside it, the same rows as the standings on the site
  const rows = (
    [
      [data.points, 'seasonRecap.points'],
      [data.exact, 'seasonRecap.exact'],
      [data.winners, 'seasonRecap.winners'],
    ] as const
  )
    .map(
      ([value, key]) => `
      <tr>
        <td width="84" align="center" ${yellowCell('padding: 12px 6px; color: #000000; font-size: 22px; font-weight: 900; font-family: Arial, sans-serif;')}>${value}</td>
        <td bgcolor="${BRAND_BLUE}" class="op-blue-bg" style="background-color: ${BRAND_BLUE}; padding: 12px 14px; font-family: Arial, sans-serif;">
          <span class="op-white-text" style="color: #ffffff !important; font-size: 15px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em;">${say(key)}</span>
        </td>
      </tr>
      <tr><td height="4" colspan="2" style="line-height: 4px; font-size: 4px;">&nbsp;</td></tr>`
    )
    .join('');

  // Banner and flag strip run edge to edge; everything under them, signature included, sits in one
  // padded cell so the text lines up with the banner's own text (as in the race weekend preview).
  const top = `
    ${emailHeader}
    ${emailBanner(et(lang, 'seasonRecap.banner', { season }))}
    <img src="${process.env.FRONTEND_URL}/email-checkers.png?v=${CHECKERS_VERSION}" width="600" alt="" style="display: block; width: 100%; max-width: 100%; height: auto; border: 0; margin: -24px 0 0;" />`;
  const body = `
    <p style="margin: 0 0 14px;">${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
    <p style="margin: 0 0 18px; line-height: 1.5;">${say('seasonRecap.intro')}</p>
    ${place}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 20px;">${rows}</table>
    ${emailBanner(et(lang, 'seasonRecap.cta'), { url: `${process.env.FRONTEND_URL}/recap/${season}`, bg: BRAND_NAVY, color: '#ffffff' })}
    <p style="line-height: 1.5; margin: -8px 0 14px;">${say('seasonRecap.more')}</p>
    <p style="line-height: 1.5; margin: 0;">${say('seasonRecap.thanks')}</p>
    ${emailSignature()}
    ${emailFooter(unsubscribeUrl, lang)}`;

  return {
    from: process.env.EMAIL_FROM,
    subject: et(lang, 'seasonRecap.subject', { season }),
    html: emailDocument(
      `${top}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding: 22px 22px 26px; font-family: Arial, sans-serif;">${body}</td></tr></table>`,
      lang,
      { signature: false }
    ),
  };
};

export const sendSeasonRecapEmail = async (
  email: string,
  nickname: string,
  language: string | null | undefined,
  data: SeasonRecapMailData,
  unsubscribeUrl?: string
): Promise<boolean> => {
  const mail = renderSeasonRecap(data, nickname, language, unsubscribeUrl);
  try {
    await transporter.sendMail({ ...mail, to: recipient(nickname, email), ...unsubscribeOptions(unsubscribeUrl) });
    console.log('Season recap sent to:', nickname, `[${normalizeLang(language)}]`);
    return true;
  } catch (error) {
    console.error('Error sending season recap to', nickname, ':', maskedError(error));
    return false;
  }
};

// Sent to the admin when an idea from a player is approved for the Pit Wall.
// Everything in it is player-written text, so it is escaped everywhere and
// kept out of the subject line's control characters.
export const sendPitwallApproved = async (idea: {
  nickname: string;
  kind: string;
  title: string;
  description: string;
  adminNote?: string | null;
}): Promise<boolean> => {
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail) {
    console.error('ADMIN_EMAIL not configured — cannot send Pit Wall approval');
    return false;
  }

  const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ').trim();
  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: adminEmail,
    subject: `Pit Wall: approved ${oneLine(idea.kind)} from ${oneLine(idea.nickname)}`.slice(0, 200),
    html: emailDocument(`
      ${emailHeader}
      ${emailBanner('Approved For The Pit Wall', { bg: BRAND_BLUE, color: '#ffffff' })}
      <p><strong>${escapeHtml(idea.nickname)}</strong> suggested an <strong>${escapeHtml(idea.kind)}</strong> and you approved it:</p>
      <h2 style="color: ${BRAND_NAVY}; margin-bottom: 8px;">${escapeHtml(idea.title)}</h2>
      ${idea.description ? `<p style="white-space: pre-wrap;">${escapeHtml(idea.description)}</p>` : ''}
      ${idea.adminNote ? `<p style="color: #666;"><em>Your note: ${escapeHtml(idea.adminNote)}</em></p>` : ''}
      <p style="color: #666; font-size: 12px; margin-top: 30px;">
        It is marked approved in the Pitlane. Add it to the definitive Pit Wall when you are ready.
      </p>
    `, 'en', { signature: false }),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Pit Wall approval email sent');
    return true;
  } catch (error) {
    console.error('Error sending Pit Wall approval email:', maskedError(error));
    return false;
  }
};

// Sent to the admin the moment a player submits something on the Pit Wall, so
// new ideas and messages don't sit unseen until someone opens the Pitlane. Player-written
// text throughout, so it is escaped and kept out of the subject's control characters.
// A message is read, not decided on: its text is the body, with no separate title.
export const sendPitwallSubmitted = async (idea: {
  nickname: string;
  kind: string;
  title: string;
  description: string;
}): Promise<boolean> => {
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail) {
    console.error('ADMIN_EMAIL not configured — cannot send Pit Wall submission notice');
    return false;
  }

  const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ').trim();
  const isMessage = idea.kind === 'message';
  const pitlaneUrl = `${process.env.FRONTEND_URL}/pitlane`;
  const content = isMessage
    ? `
      <p><strong>${escapeHtml(idea.nickname)}</strong> sent a <strong>message</strong>:</p>
      <p style="white-space: pre-wrap;">${escapeHtml(idea.description || idea.title)}</p>
      <p style="color: #666; font-size: 12px; margin-top: 30px;">
        Read it in the Pitlane (Pit Wall Ideas). Mark it handled there to answer: your note shows in the player's list.
      </p>`
    : `
      <p><strong>${escapeHtml(idea.nickname)}</strong> submitted an <strong>${escapeHtml(idea.kind)}</strong>:</p>
      <h2 style="color: ${BRAND_NAVY}; margin-bottom: 8px;">${escapeHtml(idea.title)}</h2>
      ${idea.description ? `<p style="white-space: pre-wrap;">${escapeHtml(idea.description)}</p>` : ''}
      <p style="color: #666; font-size: 12px; margin-top: 30px;">
        It is waiting for your decision in the Pitlane (Pit Wall Ideas).
      </p>`;
  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: adminEmail,
    subject: `Pit Wall: new ${oneLine(idea.kind)} from ${oneLine(idea.nickname)}`.slice(0, 200),
    html: emailDocument(`
      ${emailHeader}
      ${emailBanner(isMessage ? 'New Pit Wall Message' : 'New Pit Wall Suggestion', { url: pitlaneUrl, bg: BRAND_BLUE, color: '#ffffff' })}
      ${content}
    `, 'en', { signature: false }),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Pit Wall submission notice sent');
    return true;
  } catch (error) {
    console.error('Error sending Pit Wall submission notice:', maskedError(error));
    return false;
  }
};

// ---- Weekend flags: mail to the owner only, in English ---------------------------------------------

export interface FlagForEmail {
  title: string;
  kind: string | null;
  summary: string | null;
  facts: Record<string, any>;
  url: string;
  publishedAt: Date;
  event: string | null;
  source: 'fia' | 'feed';
}

const amsterdamTime = (date: Date): string =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);

// What the owner could do about a flag. Never done automatically.
const flagSuggestion = (flag: FlagForEmail): string => {
  if (flag.kind === 'driver_change') {
    const parts = [
      `In the Pitlane card <strong>Drivers not racing</strong>, mark ${escapeHtml(String(flag.facts.originalName ?? 'the driver who is out'))} as not racing${
        flag.facts.replacementName ? ` (stand-in ${escapeHtml(String(flag.facts.replacementName))})` : ''
      }.`,
    ];
    if (flag.facts.standInInTable === false) {
      parts.unshift(
        `<strong>${escapeHtml(String(flag.facts.replacementName ?? 'The stand-in'))}${
          flag.facts.replacementNumber ? ` (#${escapeHtml(String(flag.facts.replacementNumber))})` : ''
        } is not in our driver table</strong>: add him before qualifying, or he cannot be picked.`
      );
    }
    return parts.join(' ');
  }
  if (flag.kind === 'driver_list') {
    return 'Compare the live driver list with our drivers table, and use the Pitlane card <strong>Drivers not racing</strong> if someone is out.';
  }
  return '';
};

// One mail per run listing every new flag. Returns whether it went out, so the caller can try again.
export const sendFlagsDigest = async (to: string, flags: FlagForEmail[]): Promise<boolean> => {
  const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ').trim();
  const event = flags.find((f) => f.event)?.event ?? 'Race weekend';
  const subject =
    flags.length === 1
      ? `Flag: ${oneLine(flags[0].summary ?? flags[0].title)}`
      : `Flags: ${oneLine(event)} - ${flags.length} items`;
  const pitlaneUrl = `${process.env.FRONTEND_URL}/pitlane`;

  const cards = flags
    .map((flag) => {
      const suggestion = flagSuggestion(flag);
      return `
        <div style="border-left: 6px solid ${BRAND_YELLOW}; background: #f6f6f6; padding: 12px 16px; margin: 0 0 14px 0;">
          <p style="margin: 0 0 6px 0; font-size: 17px; font-weight: bold; color: ${BRAND_NAVY};">${escapeHtml(flag.summary ?? flag.title)}</p>
          <p style="margin: 0 0 6px 0; color: #666; font-size: 12px;">${escapeHtml(flag.title)} &middot; ${escapeHtml(amsterdamTime(flag.publishedAt))} Dutch time</p>
          ${suggestion ? `<p style="margin: 0 0 6px 0;">${suggestion}</p>` : ''}
          ${flag.source === 'fia' ? `<p style="margin: 0;"><a href="${escapeHtml(flag.url)}" style="color: ${BRAND_NAVY};">Read the document</a></p>` : ''}
        </div>`;
    })
    .join('');

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to,
    subject: subject.slice(0, 200),
    html: emailDocument(`
      ${emailHeader}
      ${emailBanner('Weekend Flags', { url: pitlaneUrl, bg: BRAND_YELLOW })}
      <p>${flags.length === 1 ? 'Something' : `${flags.length} things`} that probably change${flags.length === 1 ? 's' : ''} predictions this weekend:</p>
      ${cards}
      <p style="color: #666; font-size: 12px; margin-top: 24px;">
        Players are not told anything. Everything the watcher has seen is listed in the Pitlane (Race weekend flags).
      </p>
    `, 'en', { signature: false }),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Weekend flags email sent:', flags.length, 'flag(s)');
    return true;
  } catch (error) {
    console.error('Error sending the weekend flags email:', maskedError(error));
    return false;
  }
};

export const sendWatcherFailureNotice = async (to: string, lastError: string | null): Promise<boolean> => {
  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to,
    subject: 'Weekend flags: the watcher is failing',
    html: emailDocument(`
      ${emailHeader}
      ${emailBanner('Watcher Failing', { url: `${process.env.FRONTEND_URL}/pitlane`, bg: BRAND_BLUE, color: '#ffffff' })}
      <p>The check of the FIA documents page has failed three times in a row, so no flags are coming in.</p>
      ${lastError ? `<p style="color: #666;">Last error: ${escapeHtml(lastError)}</p>` : ''}
      <p>Until it works, look at the FIA documents page by hand on this race weekend.</p>
    `, 'en', { signature: false }),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Weekend flags watcher failure notice sent');
    return true;
  } catch (error) {
    console.error('Error sending the watcher failure notice:', maskedError(error));
    return false;
  }
};

// Sent to the admin when someone signs up or deletes their own account.
// Nickname and email are player-written, so everything is escaped and kept out
// of the subject's control characters.
export interface MemberNoticeDetails {
  kind: 'joined' | 'left';
  nickname: string;
  email: string;
  language?: string | null;
  totalMembers: number;
  // Only known for someone who is leaving
  memberSince?: Date | string | null;
  totalPoints?: number | null;
  predictionCount?: number | null;
}

// Throws on failure: the caller (services/emailLog.ts) records it and retries.
export const sendMemberNotice = async (member: MemberNoticeDetails): Promise<void> => {
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail) throw new Error('ADMIN_EMAIL not configured');

  const joined = member.kind === 'joined';
  const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ').trim();
  const formatNL = (value: Date | string) =>
    new Date(value).toLocaleString('nl-NL', {
      timeZone: 'Europe/Amsterdam',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  const rows: Array<[string, string]> = [
    ['Nickname', escapeHtml(member.nickname)],
    ['Email', escapeHtml(member.email)],
    ['Language', member.language === 'nl' ? 'Dutch' : member.language === 'en' ? 'English' : 'Not set'],
  ];
  if (!joined) {
    if (member.memberSince) rows.push(['Member since', formatNL(member.memberSince)]);
    if (member.predictionCount != null) rows.push(['Predictions made', String(member.predictionCount)]);
    if (member.totalPoints != null) rows.push(['Points', String(member.totalPoints)]);
  }
  rows.push([joined ? 'Signed up' : 'Left', formatNL(new Date())]);
  rows.push(['Members now', String(member.totalMembers)]);

  const tableRows = rows
    .map(
      ([label, value], i) => `
        <tr>
          <td style="padding: 10px 14px; background-color: ${i % 2 === 0 ? BRAND_BLUE : BRAND_NAVY}; color: #ffffff; font-weight: 700; width: 38%;">${label}</td>
          <td style="padding: 10px 14px; background-color: ${i % 2 === 0 ? BRAND_BLUE : BRAND_NAVY}; color: #ffffff;">${value}</td>
        </tr>`
    )
    .join('');

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: adminEmail,
    subject: `Poule Position: ${joined ? 'new member' : 'member left'} — ${oneLine(member.nickname)}`.slice(0, 200),
    html: emailDocument(
      `
      ${emailHeader}
      ${emailBanner(joined ? 'New Member' : 'Member Left', { bg: joined ? BRAND_YELLOW : BRAND_NAVY, color: joined ? '#000000' : '#ffffff' })}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size: 14px; margin-bottom: 24px;">
        ${tableRows}
      </table>
      <p style="color: #666; font-size: 12px;">
        ${joined ? 'They have received no email from the site yet.' : 'Their account, predictions and points have been deleted.'}
      </p>
    `,
      'en',
      { signature: false }
    ),
  };

  await transporter.sendMail(mailOptions);
  console.log(`Member notice sent (${member.kind})`);
};

// Sent to the admin when the results cross-check needs a human: sources
// disagree (results held back), or results were applied on thin evidence.
// Only driver names, race names and our own wording go in — all escaped anyway.
export interface ResultsCheckAlertDetails {
  raceName: string;
  isSprint: boolean;
  season: number;
  mode: 'provisional' | 'final' | 'manual';
  action: 'apply' | 'wait' | 'hold';
  reason: string;
  warning: string | null;
  scored: number;
  driverNames: Record<number, string>;
  sources: Array<{ label: string; available: boolean; note?: string; top: number[]; firstOut: number | null }>;
  differences: Array<{ label: string; what: string }>;
}

export const sendResultsCheckAlert = async (d: ResultsCheckAlertDetails): Promise<boolean> => {
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail) {
    console.error('ADMIN_EMAIL not configured — cannot send results check alert');
    return false;
  }

  const held = d.action === 'hold';
  const nameOf = (n: number | undefined) => (n == null ? '–' : escapeHtml((d.driverNames[n] || `#${n}`).split(' ').slice(-1)[0]));
  const used = d.sources.filter((s) => s.available);

  const header = `<tr>${['Pos', ...d.sources.map((s) => s.label)]
    .map((h) => `<td style="padding: 8px 10px; background-color: ${BRAND_YELLOW}; color: #000000; font-weight: 800; font-size: 12px; text-transform: uppercase;">${escapeHtml(h)}</td>`)
    .join('')}</tr>`;

  const bodyRows: string[] = [];
  for (let i = 0; i < d.scored; i++) {
    const values = used.map((s) => s.top[i]);
    const counts = new Map<number | undefined, number>();
    values.forEach((v) => counts.set(v, (counts.get(v) ?? 0) + 1));
    const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const bg = i % 2 === 0 ? BRAND_BLUE : BRAND_NAVY;
    const cells = d.sources.map((s) => {
      const value = s.available ? s.top[i] : undefined;
      const differs = s.available && used.length > 1 && value !== common;
      const style = differs ? `background-color: ${BRAND_YELLOW}; color: #000000; font-weight: 800;` : `background-color: ${bg}; color: #ffffff;`;
      return `<td style="padding: 8px 10px; ${style}">${s.available ? nameOf(value) : '–'}</td>`;
    });
    bodyRows.push(`<tr><td style="padding: 8px 10px; background-color: ${bg}; color: #ffffff; font-weight: 700;">${i + 1}</td>${cells.join('')}</tr>`);
  }

  if (!d.isSprint) {
    const bg = d.scored % 2 === 0 ? BRAND_BLUE : BRAND_NAVY;
    const outs = used.map((s) => s.firstOut);
    const counts = new Map<number | null, number>();
    outs.forEach((v) => counts.set(v, (counts.get(v) ?? 0) + 1));
    const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const cells = d.sources.map((s) => {
      const differs = s.available && used.length > 1 && s.firstOut !== common;
      const style = differs ? `background-color: ${BRAND_YELLOW}; color: #000000; font-weight: 800;` : `background-color: ${bg}; color: #ffffff;`;
      return `<td style="padding: 8px 10px; ${style}">${s.available ? (s.firstOut ? nameOf(s.firstOut) : 'none') : '–'}</td>`;
    });
    bodyRows.push(`<tr><td style="padding: 8px 10px; background-color: ${bg}; color: #ffffff; font-weight: 700;">1st out</td>${cells.join('')}</tr>`);
  }

  const notes = d.sources.filter((s) => !s.available && s.note).map((s) => `<li>${escapeHtml(s.label)}: ${escapeHtml(s.note!)}</li>`).join('');
  const diffs = d.differences.map((x) => `<li><strong>${escapeHtml(x.label)}</strong>: ${escapeHtml(x.what)}</li>`).join('');
  const pitlaneUrl = `${process.env.FRONTEND_URL}/pitlane`;

  const headline = held ? 'Results On Hold' : 'Results Applied — Please Check';
  const intro = held
    ? 'The sources disagree about this result, so nothing was changed and no points were calculated or emailed. Check the table below, then decide in the Pitlane (Force Re-sync applies the first source in priority order: Jolpi, OpenF1, then the F1 live feed).'
    : escapeHtml(d.warning || d.reason);

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: adminEmail,
    subject: `[Poule Position] ${held ? 'Results on hold' : 'Check results'} — ${d.raceName.replace(/[\r\n]+/g, ' ')}${d.isSprint ? ' (sprint)' : ''}`.slice(0, 200),
    html: emailDocument(
      `
      ${emailHeader}
      ${emailBanner(headline, { url: pitlaneUrl, bg: held ? BRAND_YELLOW : BRAND_NAVY, color: held ? '#000000' : '#ffffff' })}
      <h2 style="color: ${BRAND_NAVY}; margin-bottom: 4px;">${escapeHtml(d.raceName)}${d.isSprint ? ' (Sprint)' : ''}</h2>
      <p style="margin-top: 0;">${intro}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size: 13px; margin: 16px 0;">
        ${header}
        ${bodyRows.join('')}
      </table>
      ${diffs ? `<p style="margin-bottom: 4px;"><strong>Where they differ</strong></p><ul style="margin-top: 0;">${diffs}</ul>` : ''}
      ${notes ? `<p style="margin-bottom: 4px;"><strong>Sources without data</strong></p><ul style="margin-top: 0;">${notes}</ul>` : ''}
      <p style="color: #666; font-size: 12px;">Yellow cells differ from what the other sources show. Context: ${escapeHtml(d.mode)} check — ${escapeHtml(d.reason)}.</p>
    `,
      'en',
      { signature: false }
    ),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Results check alert sent:', d.raceName);
    return true;
  } catch (error) {
    console.error('Error sending results check alert:', maskedError(error));
    return false;
  }
};

// Sent right after someone registers: what the game is, how a weekend works and
// the scoring in a few lines (kept in step with the Rules page). Transactional,
// so no unsubscribe link. Replies go to the sender address (kimi@).
export const sendWelcomeEmail = async (
  email: string,
  nickname: string,
  language?: string | null,
  opts: { late?: boolean; groupName?: string } = {}
): Promise<void> => {
  const lang = normalizeLang(language);
  const appUrl = process.env.FRONTEND_URL!;
  const heading = (text: string) =>
    `<h3 style="color: ${BRAND_NAVY}; margin: 24px 0 8px; font-size: 18px;">${text}</h3>`;
  const list = (items: string[]) =>
    `<ul style="margin: 0 0 8px; padding-left: 20px; line-height: 1.5;">${items.map((i) => `<li style="margin-bottom: 6px;">${i}</li>`).join('')}</ul>`;

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'welcome.subject', { name: nickname.replace(/[\r\n]+/g, ' ').trim() }).slice(0, 200),
    html: emailDocument(
      `
      ${emailHeader}
      ${emailBanner(et(lang, 'welcome.banner'), { bg: BRAND_YELLOW })}
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      ${opts.late ? `<p style="line-height: 1.5; font-style: italic;">${et(lang, 'welcome.late')}</p>` : ''}
      ${opts.groupName ? `<p style="line-height: 1.5;">${et(lang, 'welcome.group', { group: escapeHtml(opts.groupName) })}</p>` : ''}
      <p style="line-height: 1.5;">${et(lang, 'welcome.intro')}</p>

      ${heading(et(lang, 'welcome.how.title'))}
      ${list([et(lang, 'welcome.how.1'), et(lang, 'welcome.how.2'), et(lang, 'welcome.how.3')])}

      ${heading(et(lang, 'welcome.scoring.title'))}
      ${list([
        et(lang, 'welcome.scoring.exact'),
        et(lang, 'welcome.scoring.near'),
        et(lang, 'welcome.scoring.miss'),
        et(lang, 'welcome.scoring.dnf'),
        et(lang, 'welcome.scoring.sprint'),
      ])}

      <p style="line-height: 1.5; margin-top: 16px;">${et(lang, 'welcome.forgot')}</p>
      <p style="line-height: 1.5;">${et(lang, 'welcome.profile')}</p>

      <div style="margin-top: 24px;">
        ${emailBanner(et(lang, 'welcome.cta'), { url: appUrl, bg: BRAND_NAVY, color: '#ffffff' })}
      </div>
      <p style="line-height: 1.5;">${et(lang, 'welcome.tutorial')} <a href="${appUrl}/tutorial" style="color: ${BRAND_NAVY};">${et(lang, 'welcome.tutorialLink')}</a></p>
      <p style="line-height: 1.5;">${et(lang, 'welcome.rules')} <a href="${appUrl}/rules" style="color: ${BRAND_NAVY};">${et(lang, 'welcome.rulesLink')}</a></p>
      <p style="line-height: 1.5;">${et(lang, 'welcome.questions')}</p>
    `,
      lang
    ),
  };

  // Throws on failure: the caller (services/emailLog.ts) records it and retries.
  await transporter.sendMail(mailOptions);
  console.log('Welcome email sent to:', nickname, `[${lang}]`);
};

// Internal ops alert — e.g. results still unavailable from the API after the retry window
export const sendAdminAlert = async (subject: string, message: string): Promise<boolean> => {
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail) {
    console.error('ADMIN_EMAIL not configured — cannot send admin alert:', subject);
    return false;
  }

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: adminEmail,
    subject: `[Poule Position Alert] ${subject}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        ${emailHeader}
        <h2 style="color: ${BRAND_NAVY};">Ops Alert</h2>
        <p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>
      </div>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Admin alert sent:', subject);
    return true;
  } catch (error) {
    console.error('Error sending admin alert:', maskedError(error));
    return false;
  }
};
