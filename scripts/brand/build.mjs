/**
 * Draws every brand image from one mark, so the favicon, the PWA icons, the
 * share image and the Navbar logo cannot drift apart.
 *
 *   node scripts/brand/build.mjs            # icons and share image
 *   node scripts/brand/build.mjs --icons    # icons only
 *
 * Dev-only: the output is committed and the site build never runs this. Icons
 * are rasterised by sharp (installed with Next). The share image is
 * og-image.html, photographed by headless Chrome or Edge so that it uses the
 * site's own fonts. If MARK changes, copy it to DSAverseLogo in Navbar.jsx.
 */
import { writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(import.meta.dirname, '../..');
const out = (p) => join(ROOT, p);

/* A three-node tree in a hexagon. Only three nodes, and heavy ones: the mark
   has to survive being 16 pixels wide in a browser tab. */
const GRADIENT = `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3B82F6"/><stop offset=".5" stop-color="#8B5CF6"/><stop offset="1" stop-color="#EC4899"/></linearGradient>`;
const MARK = `<polygon points="16,3 27.3,9.5 27.3,22.5 16,29 4.7,22.5 4.7,9.5" fill="url(#g)" stroke="url(#g)" stroke-width="3" stroke-linejoin="round"/>`
    + `<path d="M10.6 20.6 16 10.8 21.4 20.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`
    + `<g fill="#fff"><circle cx="16" cy="10.6" r="3.2"/><circle cx="10.6" cy="20.8" r="3.2"/><circle cx="21.4" cy="20.8" r="3.2"/></g>`;

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="512" height="512" role="img" aria-label="DSAverse"><defs>${GRADIENT}</defs>${body}</svg>\n`;
const icon = svg(MARK);
/* Full-bleed background, mark inside the 80% safe zone: Android and iOS crop it. */
const tile = (scale) => svg(`<rect width="32" height="32" fill="#020617"/><g transform="translate(${16 - 16 * scale} ${16 - 16 * scale}) scale(${scale})">${MARK}</g>`);

const png = (source, size) => sharp(Buffer.from(source), { density: 72 * Math.max(1, size / 512) * 2 })
    .resize(size, size).png({ compressionLevel: 9 }).toBuffer();

/** An .ico is a small directory followed by ordinary PNG files. */
function ico(images) {
    const head = Buffer.alloc(6 + 16 * images.length);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(images.length, 4);
    let offset = head.length;
    images.forEach(({ size, data }, i) => {
        const at = 6 + 16 * i;
        head.writeUInt8(size % 256, at);
        head.writeUInt8(size % 256, at + 1);
        head.writeUInt16LE(1, at + 4);
        head.writeUInt16LE(32, at + 6);
        head.writeUInt32LE(data.length, at + 8);
        head.writeUInt32LE(offset, at + 12);
        offset += data.length;
    });
    return Buffer.concat([head, ...images.map((i) => i.data)]);
}

writeFileSync(out('public/icon.svg'), icon);
writeFileSync(out('public/icon-maskable.svg'), tile(0.68));
writeFileSync(out('public/icon-192.png'), await png(icon, 192));
writeFileSync(out('public/icon-512.png'), await png(icon, 512));
writeFileSync(out('public/icon-maskable-512.png'), await png(tile(0.68), 512));
writeFileSync(out('public/apple-touch-icon.png'), await png(tile(0.8), 180));
writeFileSync(out('app/favicon.ico'), ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(icon, size) })))));
console.log('icons written');

if (!process.argv.includes('--icons')) {
    const browser = [
        process.env.CHROME_PATH,
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
    ].find((p) => p && existsSync(p));
    if (!browser) throw new Error('No Chrome or Edge found; set CHROME_PATH');
    const tmp = mkdtempSync(join(tmpdir(), 'dsaverse-og-'));
    const shot = join(tmp, 'og.png');
    execFileSync(browser, [
        '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
        `--user-data-dir=${join(tmp, 'profile')}`, '--force-device-scale-factor=2', '--window-size=1200,800',
        '--virtual-time-budget=3000', `--screenshot=${shot}`,
        pathToFileURL(join(import.meta.dirname, 'og-image.html')).href,
    ], { stdio: 'ignore' });
    // The window is taller than the card because headless Chrome reserves some
    // of it; crop to the card, then halve for smooth edges.
    await sharp(shot).extract({ left: 0, top: 0, width: 2400, height: 1260 })
        .resize(1200, 630).png({ palette: true, quality: 92, compressionLevel: 9 }).toFile(out('public/og-image.png'));
    console.log('og-image written');
}
