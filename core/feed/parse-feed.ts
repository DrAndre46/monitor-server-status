// Parser del feed `dedicated-server-stats.xml` (T-08; R-12, R-20, R-30; 02-design.md §3.1, §4.1).
// Funzione pura, senza I/O. L'XML si legge con il lettore minimo di `core/xml/read-xml.ts` (D-51, spostato in T-26).
// Gli errori non riportano mai testo del feed: potrebbe contenere i nomi dei giocatori (P-06).

import type { ModInfo, Player, PlayerVehicle, StatusResponse } from '../../shared/api-types';
import { XmlSyntaxError, decodeEntities, readXml, type XmlElement } from '../xml/read-xml';

/** Dati della partita, nella forma di `StatusResponse.server`. */
export type FeedServer = NonNullable<StatusResponse['server']>;

export interface ParsedFeed {
  /** `null` se il feed non riporta la partita (§4.1; formato da confermare con V-1 in T-28, D-51). */
  server: FeedServer | null;
  /** Solo gli slot occupati, nell'ordine del feed (R-20). */
  players: Player[];
  /** Mod attive, cioè quelle del salvataggio, DLC compresi (R-30). */
  mods: ModInfo[];
}

export type FeedParseErrorReason = 'INVALID_XML' | 'UNEXPECTED_FORMAT';

/** Errore tipizzato del parser (D-51): T-10 lo trasforma in `500 INTERNAL` (§4.4). */
export class FeedParseError extends Error {
  readonly reason: FeedParseErrorReason;

  constructor(reason: FeedParseErrorReason, detail: string) {
    const prefix =
      reason === 'INVALID_XML' ? 'XML del feed non valido' : 'Formato del feed inatteso';
    super(`${prefix}: ${detail}`);
    this.name = 'FeedParseError';
    this.reason = reason;
  }
}

/** Legge il feed e restituisce partita, giocatori connessi e mod attive. */
export function parseFeed(xml: string): ParsedFeed {
  const root = readFeedXml(xml);
  if (root.name !== 'Server') throw unexpected("l'elemento radice non è <Server>");
  // §4.1: la partita c'è solo se nome e mappa sono valorizzati
  if (isBlank(root.attributes.get('name')) || isBlank(root.attributes.get('mapName'))) {
    return { server: null, players: [], mods: [] };
  }
  const slots = onlyChild(root, 'Slots');
  return {
    server: {
      name: requireAttribute(root, 'name'),
      mapName: requireAttribute(root, 'mapName'),
      version: requireAttribute(root, 'version'),
      slotsUsed: readCount(slots, 'numUsed'),
      slotsTotal: readCount(slots, 'capacity'),
    },
    players: readPlayers(root, slots),
    mods: onlyChild(root, 'Mods')
      .children.filter((c) => c.name === 'Mod')
      .map(readMod),
  };
}

/** Il lettore lancia un errore neutro: qui diventa quello del feed (§4.4). */
function readFeedXml(xml: string): XmlElement {
  try {
    return readXml(xml);
  } catch (error) {
    if (error instanceof XmlSyntaxError) throw new FeedParseError('INVALID_XML', error.detail);
    throw error;
  }
}

// --- Dal documento XML ai tipi del contratto ----------------------------------------------------

function readPlayers(root: XmlElement, slots: XmlElement): Player[] {
  const vehicles = vehiclesByController(root);
  // Gli slot liberi hanno solo isUsed="false"; le coordinate x/y/z non escono mai (R-20)
  return slots.children
    .filter((slot) => slot.name === 'Player' && readBoolean(slot, 'isUsed'))
    .map((player) => {
      const name = requireText(player);
      return {
        name,
        isAdmin: readBoolean(player, 'isAdmin'),
        connectedMinutes: readCount(player, 'uptime'), // minuti dall'ultimo ingresso (V-3)
        vehicle: vehicles.get(name) ?? null,
      };
    });
}

/**
 * Veicoli guidati, per nome del giocatore: `Vehicle@controller` è l'unico legame che il feed offre (D-68).
 * Si leggono solo i veicoli con un controller (gli altri sono ~100 mezzi e attrezzi parcheggiati);
 * se due veicoli hanno lo stesso controller vale il primo.
 */
function vehiclesByController(root: XmlElement): Map<string, PlayerVehicle> {
  const byController = new Map<string, PlayerVehicle>();
  // <Vehicles> può mancare (nessun mezzo in partita): allora nessuno guida, non è un formato inatteso
  for (const section of root.children.filter((c) => c.name === 'Vehicles')) {
    for (const vehicle of section.children) {
      const controller = vehicle.attributes.get('controller');
      if (vehicle.name !== 'Vehicle' || controller === undefined || controller.trim() === '')
        continue;
      if (!byController.has(controller)) byController.set(controller, readVehicle(vehicle));
    }
  }
  return byController;
}

function readVehicle(vehicle: XmlElement): PlayerVehicle {
  return {
    name: requireAttribute(vehicle, 'name'),
    category: requireAttribute(vehicle, 'category'),
    type: requireAttribute(vehicle, 'type'),
    levels: readLevels(vehicle),
    isAiActive: vehicle.attributes.has('isAIActive') ? readBoolean(vehicle, 'isAIActive') : null,
  };
}

/** `fillTypes="DIESEL AIR"` e `fillLevels="308.973 3096.561"` sono due liste da leggere in parallelo. */
function readLevels(vehicle: XmlElement): PlayerVehicle['levels'] {
  const types = splitList(vehicle.attributes.get('fillTypes'));
  const levels = splitList(vehicle.attributes.get('fillLevels'));
  if (types.length !== levels.length) return []; // liste che non combaciano: meglio nessun livello che livelli sbagliati
  return types.map((fillType, index) => ({ fillType, level: toLevel(levels[index] ?? '') }));
}

function splitList(value: string | undefined): string[] {
  const text = (value ?? '').trim();
  return text === '' ? [] : text.split(/\s+/);
}

function toLevel(value: string): number {
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw unexpected('fillLevels in <Vehicle> non è un numero');
  return Number(value);
}

function readMod(mod: XmlElement): ModInfo {
  const name = requireAttribute(mod, 'name');
  if (name === '') throw unexpected('<Mod> con il nome vuoto');
  return {
    name,
    title: mod.text.trim(),
    // GIANTS codifica due volte autore e versione (`&amp;#93;` per `]`): si decodificano ancora (D-52)
    author: decodeEntities(requireAttribute(mod, 'author')).text,
    version: decodeEntities(requireAttribute(mod, 'version')).text,
    hash: requireAttribute(mod, 'hash'),
    isDlc: name.startsWith('pdlc_'),
  };
}

function onlyChild(parent: XmlElement, name: string): XmlElement {
  const [child, ...others] = parent.children.filter((element) => element.name === name);
  if (child === undefined || others.length > 0) {
    throw unexpected(`<${name}> mancante o ripetuto in <${parent.name}>`);
  }
  return child;
}

function requireAttribute(element: XmlElement, name: string): string {
  const value = element.attributes.get(name);
  if (value === undefined) throw unexpected(`attributo ${name} mancante in <${element.name}>`);
  return value;
}

function requireText(element: XmlElement): string {
  const text = element.text.trim();
  if (text === '') throw unexpected(`<${element.name}> senza testo`);
  return text;
}

function readCount(element: XmlElement, name: string): number {
  const value = requireAttribute(element, name);
  if (!/^\d+$/.test(value)) {
    throw unexpected(`${name} in <${element.name}> non è un numero intero`);
  }
  return Number(value);
}

function readBoolean(element: XmlElement, name: string): boolean {
  const value = requireAttribute(element, name);
  if (value !== 'true' && value !== 'false') {
    throw unexpected(`${name} in <${element.name}> non è true o false`);
  }
  return value === 'true';
}

function isBlank(value: string | undefined): boolean {
  return value === undefined || value.trim() === '';
}

function unexpected(detail: string): FeedParseError {
  return new FeedParseError('UNEXPECTED_FORMAT', detail);
}
