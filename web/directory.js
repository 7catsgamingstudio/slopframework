// Game directory: lists games from games.json with live player counts, and
// hosts the shared account panel. Built with the same library as the games.
import { createApp, identity, AccountWidget, FullscreenPass, alpha } from './lib/slop/index.js';

const app = await createApp({ clearColor: '#07080d' });
const { ui } = app;
const id = identity();
const account = new AccountWidget(id);
/** @type {{name: string, title: string, description: string, players: string, color?: string, status?: any}[]} */
let games = [];
let error = '';
let showAccount = false;

const bg = new FullscreenPass(app.gl, `
in vec2 vUv; out vec4 fragColor; uniform float uTime; uniform vec2 uResolution;
void main() {
  vec2 p = (vUv - 0.5) * vec2(uResolution.x / uResolution.y, 1.0);
  float g = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 c = 0.45 * vec2(sin(uTime * 0.11 * (fi + 1.0) + fi), cos(uTime * 0.07 * (fi + 2.0) + fi * 2.0));
    g += 0.035 / length(p - c);
  }
  vec3 col = vec3(0.02, 0.025, 0.05) + g * vec3(0.25, 0.3, 0.6);
  vec2 grid = abs(fract(p * 12.0) - 0.5);
  col += 0.025 * smoothstep(0.48, 0.5, max(grid.x, grid.y));
  fragColor = vec4(col, 1.0);
}`);

async function load() {
  try {
    const res = await fetch('games.json', { cache: 'no-store' });
    games = (await res.json()).games || [];
    error = '';
    refreshStatus();
  } catch (e) { error = 'Could not load the game list.'; }
}

async function refreshStatus() {
  await Promise.all(games.map(async (g) => {
    try { g.status = await (await fetch(`${g.name}/status`, { cache: 'no-store' })).json(); } catch { g.status = null; }
  }));
}

load();
id.me().catch(() => {});
setInterval(refreshStatus, 10_000);

let scroll = 0;
let dragY = null;

app.run(({ width, height }) => {
  bg.draw({ uTime: app.time });
  const b = app.batch;
  const p = app.input.pointer;
  const top = Math.max(20, height * 0.05);
  const acc = id.account;

  if (showAccount) {
    b.text('Games', width / 2, top, { size: 44, weight: 800, align: 'center', color: '#ffffff' });
    ui.panel('account', { w: 400, title: 'Account', y: (top + 90) / 2 }, () => {
      account.draw(ui);
      ui.separator();
      if (ui.button('Back') || ui.back()) showAccount = false;
    });
    return;
  }

  // A grid of cards: as many columns as fit, scrolling when they overflow.
  const pad = width < 560 ? 12 : 24, gap = 16;
  const cols = Math.max(1, Math.min(4, Math.floor((width - pad * 2 + gap) / (300 + gap))));
  const cw = Math.min(380, (width - pad * 2 - gap * (cols - 1)) / cols), ch = 196;
  const gridW = cols * cw + (cols - 1) * gap;
  const x0 = (width - gridW) / 2, y0 = top + 96;
  const rows = Math.ceil(games.length / cols);
  const contentH = rows * ch + Math.max(0, rows - 1) * gap;
  const maxScroll = Math.max(0, y0 + contentH + pad - height);
  if (p.pressed) p.downY = p.y;
  scroll += p.wheel * 0.6;
  if (p.pressed && p.type !== 'mouse') dragY = p.y;
  if (dragY !== null) { if (p.down) { scroll += dragY - p.y; dragY = p.y; } else dragY = null; }
  if (ui.input.pressed('ArrowDown')) scroll += 120;
  if (ui.input.pressed('ArrowUp')) scroll -= 120;
  scroll = Math.max(0, Math.min(maxScroll, scroll));

  b.text('Games', x0, top - scroll, { size: 44, weight: 800, color: '#ffffff' });
  b.text(acc ? `Signed in as ${acc.name}${acc.claimed ? '' : ' (guest)'}` : '', x0, top + 56 - scroll, { size: 15, color: '#9aa3b8' });
  const accBtn = { x: x0 + gridW - 120, y: top + 8 - scroll, w: 120, h: 38 };
  const over = (r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
  b.rect(accBtn.x, accBtn.y, accBtn.w, accBtn.h, over(accBtn) ? '#3a4466' : '#262d44', 10);
  b.text('Account', accBtn.x + accBtn.w / 2, accBtn.y + accBtn.h / 2, { size: 15, weight: 700, align: 'center', baseline: 'middle', color: '#ffffff' });
  if (over(accBtn) && p.released) showAccount = true;

  if (error) b.text(error, x0, y0 - scroll, { size: 16, color: '#ff8a8a' });
  else if (!games.length) b.text('Loading…', x0, y0 - scroll, { size: 16, color: '#9aa3b8' });
  games.forEach((g, i) => {
    const x = x0 + (i % cols) * (cw + gap), y = y0 + Math.floor(i / cols) * (ch + gap) - scroll;
    if (y > height || y + ch < 0) return;
    const c = g.color || '#4f7cff';
    const card = { x, y, w: cw, h: ch };
    const hover = over(card) && p.type === 'mouse';
    b.rect(x, y + 4, cw, ch, '#00000066', 14);
    b.rect(x, y, cw, ch, hover ? '#1a2034f4' : '#121726ee', 14);
    b.rect(x, y, cw, 6, c, 3);
    b.text(g.title || g.name, x + 18, y + 20, { size: 22, weight: 800, color: '#ffffff' });
    b.text(g.description || '', x + 18, y + 54, { size: 13, color: '#aab2c5', maxWidth: cw - 36, lineHeight: 1.3 });
    const online = g.status ? `${g.status.players} online` : 'offline';
    b.text(`${g.players || ''} players · ${online}`, x + 18, y + ch - 30, { size: 12, color: alpha(c, 0.95) });
    const btn = { x: x + cw - 96, y: y + ch - 46, w: 80, h: 34 };
    b.rect(btn.x, btn.y, btn.w, btn.h, hover ? alpha(c, 1) : alpha(c, 0.8), 9);
    b.text('Play', btn.x + btn.w / 2, btn.y + btn.h / 2, { size: 15, weight: 700, align: 'center', baseline: 'middle', color: '#ffffff' });
    // A tap anywhere on the card opens it (not the end of a scroll drag).
    if (over(card) && p.released && Math.abs((p.y - (p.downY ?? p.y))) < 8) location.href = `${g.name}/`;
  });
});
