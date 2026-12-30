// Jacky-D: flip cards off the top of your deck onto your pile as fast as you
// can; the first to lay down the jack of diamonds wins. Up to eight people
// at one table (bots fill it up to four). Built on the library's generic card
// table (client/src/cards + server/cards).
import {
  createApp, GameClient, identity, AccountWidget, createTheme, defaultTheme, CardTable, drawCard, SEAT_COLORS,
  RoomList, drawOpenRooms, drawRoomList,
} from '../lib/slop/index.js';

const theme = createTheme(defaultTheme, {
  font: '"Trebuchet MS", system-ui, sans-serif',
  colors: { primary: '#d7263d', primaryHover: '#e8495c', accent: '#f2c14e', focus: '#f2c14e', panel: '#0b1f18ee', selection: '#d7263d44' },
});
const app = await createApp({ clearColor: '#0c2a20', theme });
const { ui, input, audio } = app;
const id = identity();
const client = new GameClient({ game: 'jackyd' });
const account = new AccountWidget(id);
const table = new CardTable(client, { zoom: 0.92 });
const roomList = new RoomList(client, { kinds: ['table'] });
const JACK_OF_DIAMONDS = { s: 1, r: 11 };

/** @type {'connecting'|'menu'|'lobby'|'table'|'account'|'help'|'rooms'} */
let screen = 'connecting';
let connectError = '';
let statusMsg = '';
let busy = false;
let joinCode = '';
let confirmLeave = false;
let blocked = false;
let flash = 0; // seconds of "JACK!" flash after the winning drop

async function connect() {
  screen = 'connecting';
  connectError = '';
  try {
    await id.me();
    await client.connect();
    screen = 'menu';
  } catch (e) {
    connectError = e.message || String(e);
  }
}

client.on('reconnecting', () => { statusMsg = 'Connection lost — reconnecting…'; });
client.on('open', () => { statusMsg = ''; });
client.on('room', (r) => {
  if (!r && ['lobby', 'table'].includes(screen)) { screen = 'menu'; table.reset(); }
  if (r && ['menu', 'help', 'account', 'rooms'].includes(screen)) screen = 'lobby';
});

async function act(fn) {
  if (busy) return;
  busy = true;
  statusMsg = '';
  try { await fn(); } catch (e) { statusMsg = e.message || String(e); }
  busy = false;
}

// --- sound -------------------------------------------------------------------------

const sfx = {
  take: () => audio.noise({ duration: 0.04, volume: 0.06, freq: 2400 }),
  snap: (mine) => audio.noise({ duration: 0.06, volume: mine ? 0.14 : 0.05, freq: 900 }),
  back: () => audio.tone({ freq: 220, duration: 0.08, volume: 0.06, type: 'triangle', slide: 0.7 }),
  win: () => [0, 4, 7, 12, 16].forEach((s, i) => audio.tone({ freq: 523 * 2 ** (s / 12), duration: 0.2, delay: i * 0.09, volume: 0.12, type: 'square' })),
  lose: () => [7, 4, 0].forEach((s, i) => audio.tone({ freq: 330 * 2 ** (s / 12), duration: 0.22, delay: i * 0.14, volume: 0.1, type: 'triangle' })),
};

table.onTake = () => sfx.take();
table.onMove = (m, mine) => {
  if (!m.ok) { if (mine) sfx.back(); return; }
  sfx.snap(mine);
  if (m.c.s === JACK_OF_DIAMONDS.s && m.c.r === JACK_OF_DIAMONDS.r) {
    flash = 2.5;
    if (m.s === table.seat) sfx.win(); else sfx.lose();
  }
};

// --- table screen ---------------------------------------------------------------------

const seatColor = (i) => SEAT_COLORS[i % SEAT_COLORS.length];

function drawFelt(width, height) {
  const b = app.batch;
  b.gradientRect(0, 0, width, height, '#12402f', '#0a2219');
  const r = Math.min(width, height) * 0.49 * table.zoom;
  const cx = width / 2, cy = height / 2;
  b.circle(cx, cy + 6, r + 16, '#00000055');
  b.circle(cx, cy, r + 14, '#5b3a1e');
  b.circle(cx, cy, r + 8, '#7a4f2a');
  b.circle(cx, cy, r, '#1d6b4a');
  b.circle(cx, cy, r * 0.97, '#1f7350');
  b.ring(cx, cy, r * 0.36, '#ffffff14', 2);
  // The table's emblem: the card to look for.
  b.push();
  b.translate(cx, cy);
  b.rotate(-0.12);
  const s = Math.min(width, height) / 1000;
  b.scale(s * 0.9);
  drawCard(b, JACK_OF_DIAMONDS, { w: 84, h: 120, px: s * 0.9 });
  b.rect(-46, -64, 92, 128, '#1f7350b8', 9);
  b.pop();
  b.text('FIND ME', cx, cy + Math.min(width, height) * 0.09, { size: Math.max(11, Math.min(width, height) * 0.018), weight: 800, color: '#ffffff55', align: 'center', baseline: 'middle' });
}

/** Label the deck and pile slots (pile-local coordinates). */
function decorate(b, p) {
  if (!p.lb) return;
  b.push();
  const px = table.scale;
  b.scale(1 / px);
  b.text(p.lb.toUpperCase(), 0, 76 * px, { size: 12 * px, weight: 800, color: '#ffffff55', align: 'center', baseline: 'middle' });
  b.pop();
}

/** Name plates and card counts at each seat (upright on screen). */
function drawSeats(width, height) {
  const v = table.state;
  if (!v) return;
  const b = app.batch;
  // Narrow screens: one short line that fits between a seat's deck and pile.
  const small = width < 700, size = small ? 11 : 15, hh = small ? 9 : 20;
  const edge = (table.pile('deck0')?.y || 330) + 88; // seat 0 is not rotated
  v.seats.forEach((s, i) => {
    const deck = table.pile(`deck${i}`), pile = table.pile(`pile${i}`);
    const me = i === table.seat;
    const label = small ? `${me ? 'You' : s.name} · ${deck ? deck.n : 0}` : `${s.name}${me ? ' (you)' : ''}`;
    const info = small ? '' : `${deck ? deck.n : 0} left · ${pile ? pile.n : 0} flipped`;
    const w = Math.max(b.measureText(label, { size, weight: 800 }).width, b.measureText(info, { size: 12 }).width) + (small ? 14 : 24);
    // Just outside the seat's cards, whatever its direction, and on screen.
    const [ux, uy] = table.seatPos(i, 0, 1);
    const [ox, oy] = table.toScreen(ux, uy);
    const dx = (ox - table.cx) / table.scale, dy = (oy - table.cy) / table.scale;
    const d = edge * table.scale + Math.abs(dx) * w / 2 + Math.abs(dy) * hh;
    const x = Math.max(w / 2 + 4, Math.min(width - w / 2 - 4, table.cx + dx * d));
    const y = Math.max(hh + 4, Math.min(height - hh - 4, table.cy + dy * d));
    const win = v.winner === i;
    b.rect(x - w / 2, y - hh, w, hh * 2, win ? '#f2c14e' : '#000000aa', small ? 6 : 10);
    b.rect(x - w / 2, y - hh, small ? 4 : 5, hh * 2, seatColor(i), 3);
    b.text(label, small ? x + 2 : x, small ? y : y - 7, { size, weight: 800, align: 'center', baseline: 'middle', color: win ? '#1b1b22' : '#ffffff' });
    if (info) b.text(info, x, y + 9, { size: 12, align: 'center', baseline: 'middle', color: win ? '#1b1b22' : '#ffffffaa' });
  });
}

function tableScreen(width, height, dt) {
  table.update(dt, input.pointer, { x: 0, y: 0, w: width, h: height }, blocked || confirmLeave);
  app.canvas.style.cursor = table.cssCursor;
  drawFelt(width, height);
  table.draw(app.batch, { decorate, names: width >= 700 });
  drawSeats(width, height);
  const v = table.state;
  const b = app.batch;
  if (v && v.winner >= 0) {
    flash = Math.max(0, flash - dt);
    const name = v.seats[v.winner].name;
    const mine = v.winner === table.seat;
    const t = mine ? 'YOU WIN!' : `${name} wins`;
    const size = Math.min(72, width / 10);
    const pulse = 1 + Math.sin(app.time * 8) * 0.03 * (flash > 0 ? 1 : 0);
    b.rect(0, height * 0.36, width, size * 2.3, '#000000aa');
    b.push();
    b.translate(width / 2, height * 0.36 + size * 0.75);
    b.scale(pulse);
    b.text(t, 3, 4, { size, weight: 900, align: 'center', baseline: 'middle', color: '#00000088' });
    b.text(t, 0, 0, { size, weight: 900, align: 'center', baseline: 'middle', color: mine ? '#f2c14e' : '#ffffff' });
    b.pop();
    b.text(`${mine ? 'You' : name} ${v.winText || 'won'}!`, width / 2, height * 0.36 + size * 1.75, { size: Math.max(14, size * 0.3), align: 'center', baseline: 'middle', color: '#ffffffcc' });
  } else if (v && !v.seats.length) {
    b.text('Dealing…', width / 2, height / 2, { size: 20, align: 'center', color: '#ffffff' });
  } else if (v && table.seat >= 0 && (table.pile(`pile${table.seat}`)?.n || 0) === 0 && !table.held) {
    b.text('Drag cards from your deck onto your pile — fast!', width / 2, height / 2 + Math.min(width, height) * 0.2, { size: Math.min(16, width / 32), weight: 700, align: 'center', baseline: 'middle', color: '#ffffffcc' });
  }
  if (table.seat < 0 && v) b.text('Spectating', 16, 16, { size: 16, weight: 800, color: '#f2c14e' });
}

function tableOverlay() {
  const room = client.room;
  if (!room) return;
  if (room.phase === 'lobby') { screen = 'lobby'; app.canvas.style.cursor = 'default'; return; }
  if (ui.back()) confirmLeave = !confirmLeave;
  ui.panel('leavebtn', { w: 120, anchor: 'top-left', background: false, padding: 12 }, () => {
    if (ui.button('Leave')) confirmLeave = true;
  });
  if (confirmLeave) {
    ui.panel('leave', { w: 320, title: 'Leave the table?' }, () => {
      ui.label('A bot takes over your seat.', { dim: true });
      ui.row(2, () => {
        if (ui.button('Keep playing', { primary: true })) confirmLeave = false;
        if (ui.button('Leave')) act(async () => { confirmLeave = false; table.reset(); await client.leaveRoom(); screen = 'menu'; });
      });
    });
  }
}

// --- menus ------------------------------------------------------------------------------

function drawTitle(width, y) {
  const b = app.batch;
  const word = 'JACKY-D';
  const size = Math.min(96, width / 7);
  const total = b.measureText(word, { size, weight: 900, font: theme.font }).width;
  let x = width / 2 - total / 2;
  for (let i = 0; i < word.length; i++) {
    const bob = Math.sin(app.time * 3 + i * 0.6) * 4;
    const c = i % 2 ? '#ffffff' : '#d7263d';
    b.text(word[i], x + 4, y + bob + 5, { size, weight: 900, font: theme.font, color: '#00000066' });
    x += b.text(word[i], x, y + bob, { size, weight: 900, font: theme.font, color: c });
  }
}

/** Cards raining behind the menus. */
const rain = Array.from({ length: 18 }, (_, i) => ({ x: Math.random(), y: Math.random(), r: Math.random() * 6, v: 0.04 + Math.random() * 0.06, s: i % 4, k: 1 + (i * 5) % 13 }));
function menuBackground(width, height, dt) {
  const b = app.batch;
  b.gradientRect(0, 0, width, height, '#12402f', '#0a2219');
  for (const c of rain) {
    c.y += c.v * dt; c.r += dt * c.v * 4;
    if (c.y > 1.15) { c.y = -0.15; c.x = Math.random(); }
    b.push();
    b.translate(c.x * width, c.y * height);
    b.rotate(c.r);
    b.scale(0.8);
    drawCard(b, c.k === 11 && c.s === 1 ? JACK_OF_DIAMONDS : { s: c.s, r: c.k }, { w: 84, h: 120, px: 0.8 });
    b.pop();
  }
  b.rect(0, 0, width, height, '#0a221988');
}

function menuScreen(width, height) {
  drawTitle(width, Math.max(24, height * 0.08));
  ui.panel('menu', { w: 380, y: Math.max(130, height * 0.08 + 120) }, () => {
    const acc = id.account;
    ui.label(acc ? `Playing as ${acc.name}` : '', { dim: true, align: 'center' });
    if (ui.button('Quick Play', { primary: true })) act(async () => { await client.quickMatch('table'); screen = 'lobby'; });
    if (ui.button('Create Private Table')) act(async () => { await client.createRoom('table', true); screen = 'lobby'; });
    ui.row(2, () => {
      joinCode = ui.textField('code', joinCode.toUpperCase(), { placeholder: 'Room code', maxLength: 5 });
      if (ui.button('Join') || ui.submitted === 'code') act(async () => { await client.joinRoom(joinCode); screen = 'lobby'; });
    });
    const open = drawOpenRooms(ui, roomList, { title: 'Open tables', empty: 'None right now — Quick Play starts one.' });
    if (open) act(async () => { await client.joinRoom(open.id); screen = 'lobby'; });
    if (ui.button('Browse & Watch Tables')) { screen = 'rooms'; roomList.refresh(); }
    ui.row(2, () => {
      if (ui.button('How to play')) screen = 'help';
      if (ui.button('Account')) screen = 'account';
    });
  });
}

function roomsScreen() {
  ui.panel('rooms', { w: 460, title: 'Tables' }, () => {
    const pick = drawRoomList(ui, roomList, { empty: 'No public tables right now.' });
    if (pick) act(async () => { if (pick.join) await client.joinRoom(pick.room.id); else await client.spectate(pick.room.id); screen = 'lobby'; });
    if (ui.button('Back') || ui.back()) screen = 'menu';
  });
}

function helpScreen() {
  ui.panel('help', { w: 440, title: 'How to play' }, () => {
    ui.label('Everyone has their own shuffled deck.', {});
    ui.label('Drag the top card of your deck onto your pile, then the next, as fast as you can. (Click a card to pick it up, click again to put it down.)', { dim: true, size: 14 });
    ui.label('The first player to lay down the Jack of Diamonds wins.', { color: theme.colors.accent });
    ui.label('You can watch everyone else flipping too — but you only see a card once it lands.', { dim: true, size: 14 });
    if (ui.button('Back') || ui.back()) screen = 'menu';
  });
}

function lobbyScreen() {
  const room = client.room;
  if (!room) { screen = 'menu'; return; }
  const meta = room.meta || {};
  const me = room.players.find((p) => client.player && p.id === client.player.id);
  ui.panel('lobby', { w: 440, title: room.private ? `Table ${room.code}` : 'Quick Play' }, () => {
    if (room.private) ui.label(`Share the code ${room.code} with friends.`, { dim: true, size: 14 });
    if (!me) ui.label('You are spectating.', { color: theme.colors.accent });
    if (meta.result) {
      ui.label(`Last game: ${meta.result.name} ${meta.result.text}.`, { color: theme.colors.accent, size: 14 });
      ui.separator();
    }
    ui.label(`Players (${room.players.length}/${room.max})`, { weight: 800 });
    for (const p of room.players) {
      const tags = [p.id === meta.host ? 'host' : '', p.ready ? 'ready' : ''].filter(Boolean).join(' · ');
      ui.selectable(p.name, client.player && p.id === client.player.id, { id: 'p' + p.id, right: tags });
    }
    const bots = (meta.fill || 0) - room.players.length;
    if (bots > 0) ui.label(`${bots} bot${bots > 1 ? 's' : ''} will join in.`, { dim: true, size: 14 });
    if (room.phase === 'playing') ui.label('Game in progress — you can watch.', { color: theme.colors.accent, align: 'center' });
    else if (meta.countdown > 0) ui.label(`Dealing in ${Math.ceil(meta.countdown)}…`, { color: theme.colors.focus, align: 'center', size: 20, weight: 800 });
    else ui.label('Ready up to deal.', { dim: true, size: 14, align: 'center' });
    ui.row(me && me.id === meta.host && room.private ? 3 : 2, () => {
      if (me && room.phase === 'lobby' && ui.button(me.ready ? 'Not ready' : 'Ready', { primary: !me.ready })) client.send('ready', { ready: !me.ready });
      if (me && me.id === meta.host && room.private && room.phase === 'lobby' && ui.button('Deal')) client.send('start');
      if (ui.button('Leave') || ui.back()) act(async () => { await client.leaveRoom(); screen = 'menu'; });
    });
  });
}

function accountScreen() {
  ui.panel('account', { w: 400, title: 'Account' }, () => {
    account.draw(ui);
    ui.separator();
    if (ui.button('Back') || ui.back()) {
      screen = 'menu';
      const acc = id.account;
      if (acc && client.player && (acc.id !== client.player.id || acc.name !== client.player.name)) { client.close(); connect(); }
    }
  });
}

// --- frame ---------------------------------------------------------------------------------

/** @type {any} */ (window).__jackyd = { client, table, app, get screen() { return screen; } };

connect();

app.run(({ dt, width, height }) => {
  const room = client.room;
  // Sit down at the table whenever our room deals a game.
  if (room && (room.phase === 'playing' || room.phase === 'results') && table.state && screen === 'lobby') screen = 'table';
  if (screen === 'table') {
    tableScreen(width, height, dt);
    tableOverlay();
  } else {
    menuBackground(width, height, dt);
    switch (screen) {
      case 'connecting':
        drawTitle(width, height * 0.12);
        ui.panel('connecting', { w: 340 }, () => {
          if (connectError) {
            ui.label('Could not connect', { weight: 800 });
            ui.label(connectError, { dim: true, size: 14 });
            if (ui.button('Retry', { primary: true })) connect();
          } else ui.label('Connecting…', { align: 'center' });
        });
        break;
      case 'menu': menuScreen(width, height); break;
      case 'lobby': lobbyScreen(); break;
      case 'help': helpScreen(); break;
      case 'rooms': roomsScreen(); break;
      case 'account': accountScreen(); break;
    }
  }
  blocked = ui.wantsPointer;
  if (statusMsg) {
    const w = app.batch.measureText(statusMsg, { size: 14 }).width + 32;
    app.batch.rect(width / 2 - w / 2, height - 44, w, 32, '#000000cc', 8);
    app.batch.text(statusMsg, width / 2, height - 28, { size: 14, align: 'center', baseline: 'middle', color: '#ffd0d6' });
  }
});
