// Test a tabella degli stati del server (T-10; 02-design.md §4.1, §4.3, §4.4; D-54).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ServerState, StatusResponse } from '../../shared/api-types';
import { parseFeed, type FeedServer, type ParsedFeed } from '../../core/feed/parse-feed';
import {
  NOTE_GAME_PAUSED,
  NOTE_WEB_DOWN,
  deriveStatus,
  type FeedOutcome,
} from '../../core/status/derive-status';

const CHECKED_AT = new Date('2026-11-04T10:00:00.000Z');

function server(slotsUsed: number): FeedServer {
  return { name: 'Partita', mapName: 'Mappa', version: '1.0.0.0', slotsUsed, slotsTotal: 8 };
}

const PLAYERS = [
  { name: 'Giocatore1', isAdmin: true, connectedMinutes: 59, vehicle: null },
  { name: 'Giocatore2', isAdmin: false, connectedMinutes: 3, vehicle: null },
];
const MODS = [
  {
    name: 'FS25_Mod',
    title: 'Mod',
    author: 'Autore',
    version: '1.0.0.0',
    hash: 'h1',
    isDlc: false,
  },
  {
    name: 'pdlc_dlc',
    title: 'DLC',
    author: 'GIANTS',
    version: '1.0.0.0',
    hash: 'h2',
    isDlc: true,
  },
];

const playing: ParsedFeed = { server: server(2), players: PLAYERS, mods: MODS };
// Un solo giocatore è il limite di «numUsed ≥ 1» (R-10): basta lui per essere IN_GIOCO
const justOne: ParsedFeed = { server: server(1), players: PLAYERS.slice(0, 1), mods: MODS };
const waiting: ParsedFeed = { server: server(0), players: [], mods: MODS };
const noGame: ParsedFeed = { server: null, players: [], mods: [] };

const ok = (feed: ParsedFeed, responseMs = 120): FeedOutcome => ({ kind: 'ok', feed, responseMs });
const unreachable: FeedOutcome = { kind: 'unreachable' };

function derive(
  feed: FeedOutcome,
  tcpPingMs: number | null,
  commandsEnabled = false,
): StatusResponse {
  return deriveStatus({ feed, tcpPingMs, checkedAt: CHECKED_AT, commandsEnabled });
}

describe('deriveStatus: commandsEnabled (R-44, D-112)', () => {
  it('riporta il valore deciso da chi chiama, in ogni stato', () => {
    for (const feed of [ok(playing), ok(waiting), ok(noGame), unreachable]) {
      expect(derive(feed, null, true).commandsEnabled).toBe(true);
      expect(derive(feed, null, false).commandsEnabled).toBe(false);
    }
  });
});

describe('deriveStatus: stato, partita e note (§4.1, §4.4)', () => {
  it.each<{
    title: string;
    feed: FeedOutcome;
    tcp: number | null;
    state: ServerState;
    notes: string[];
  }>([
    { title: 'numUsed ≥ 1 → IN_GIOCO', feed: ok(playing), tcp: 20, state: 'IN_GIOCO', notes: [] },
    {
      title: 'numUsed = 1 (il limite) → IN_GIOCO, senza la nota della pausa',
      feed: ok(justOne),
      tcp: 20,
      state: 'IN_GIOCO',
      notes: [],
    },
    {
      title: 'numUsed = 0 → IN_ATTESA con la nota della pausa',
      feed: ok(waiting),
      tcp: 20,
      state: 'IN_ATTESA',
      notes: [NOTE_GAME_PAUSED],
    },
    {
      title: 'feed senza partita → FERMA provvisoria, senza note (D-54)',
      feed: ok(noGame),
      tcp: 20,
      state: 'FERMA',
      notes: [],
    },
    {
      title: 'feed che non risponde, TCP sì → IRRAGGIUNGIBILE con la nota',
      feed: unreachable,
      tcp: 20,
      state: 'IRRAGGIUNGIBILE',
      notes: [NOTE_WEB_DOWN],
    },
    {
      title: 'né feed né TCP → IRRAGGIUNGIBILE, senza note',
      feed: unreachable,
      tcp: null,
      state: 'IRRAGGIUNGIBILE',
      notes: [],
    },
  ])('$title', ({ feed, tcp, state, notes }) => {
    const status = derive(feed, tcp);
    expect(status.state).toBe(state);
    expect(status.notes).toEqual(notes);
  });

  it('in gioco riporta partita, giocatori e numero di mod del feed', () => {
    const status = derive(ok(playing), 20);
    expect(status.server).toEqual(server(2));
    expect(status.players).toEqual(PLAYERS);
    expect(status.activeModCount).toBe(2);
  });

  it('in attesa riporta comunque partita e mod', () => {
    const status = derive(ok(waiting), 20);
    expect(status.server).toEqual(server(0));
    expect(status.players).toEqual([]);
    expect(status.activeModCount).toBe(2);
  });

  it.each([
    ['FERMA', ok(noGame)],
    ['IRRAGGIUNGIBILE', unreachable],
  ])('in %s non ci sono partita, giocatori né conteggio delle mod', (_state, feed) => {
    const status = derive(feed, 20);
    expect(status.server).toBeNull();
    expect(status.players).toEqual([]);
    expect(status.activeModCount).toBeNull();
  });

  it('lo stato segue numUsed anche se i giocatori elencati sono meno', () => {
    expect(derive(ok({ ...playing, players: [] }), 20).state).toBe('IN_GIOCO');
  });
});

describe('deriveStatus: ping (R-13, §4.3)', () => {
  it.each<{ title: string; feed: FeedOutcome; tcp: number | null; ping: StatusResponse['ping'] }>([
    {
      title: 'TCP riuscito → ms del TCP',
      feed: ok(playing, 120),
      tcp: 23.4,
      ping: { ms: 23.4, method: 'tcp' },
    },
    {
      title: 'TCP fallito, feed letto → tempo di risposta del feed',
      feed: ok(playing, 120),
      tcp: null,
      ping: { ms: 120, method: 'feed' },
    },
    {
      title: 'TCP fallito, feed senza partita → tempo del feed',
      feed: ok(noGame, 80),
      tcp: null,
      ping: { ms: 80, method: 'feed' },
    },
    {
      title: 'TCP riuscito, feed che non risponde → ms del TCP',
      feed: unreachable,
      tcp: 31,
      ping: { ms: 31, method: 'tcp' },
    },
    { title: 'né TCP né feed → nessun ping', feed: unreachable, tcp: null, ping: null },
  ])('$title', ({ feed, tcp, ping }) => {
    expect(derive(feed, tcp).ping).toEqual(ping);
  });
});

describe('deriveStatus: campi comuni', () => {
  it('checkedAt è l’ora ricevuta in ISO; avvio e «acceso da» restano vuoti fino a T-28', () => {
    for (const feed of [ok(playing), ok(waiting), ok(noGame), unreachable]) {
      const status = derive(feed, null);
      expect(status.checkedAt).toBe('2026-11-04T10:00:00.000Z');
      expect(status.startup).toBeNull();
      expect(status.runningSince).toBeNull();
    }
  });
});

describe('deriveStatus: fixture del feed acceso', () => {
  const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
  const parsed = parseFeed(readFileSync(join(fixtures, 'feed-acceso.xml'), 'utf8'));

  it('dà IN_GIOCO con 6 giocatori su 8 e 1001 mod attive', () => {
    const status = derive(ok(parsed), 25);
    expect(status.state).toBe('IN_GIOCO');
    expect(status.server).toMatchObject({ mapName: 'Illschwang', slotsUsed: 6, slotsTotal: 8 });
    expect(status.players).toHaveLength(6);
    expect(status.activeModCount).toBe(1001);
    expect(status.notes).toEqual([]);
  });
});
