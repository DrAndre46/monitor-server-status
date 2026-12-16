// Gestione delle mod dal sito (T-51, T-52; R-45, P-12; D-109, D-117, D-119, D-120; 02-design.md §3.2, §6.5). Le
// rotte `/api/mods/installed|catalog|activate|deactivate|delete|install` passano da `handleModsRoute`, chiamato
// dall'unica funzione `api/mods/[action].ts`: Vercel Hobby ammette 12 funzioni per deploy e `api/` ne aveva già 11
// (D-119). Installa da ModHub (D-120) ha il suo corpo `{ id }` e cerca i file nuovi nell'elenco riletto; il catalogo
// ModHub è una lettura, come l'elenco.
// Elenco (GET): sessione, Production, login e pagina Mod di GIANTS, più il salvataggio per segnare le mod usate.
// Azione (POST): protezioni (`guards.ts`, con l'attesa di 60 s delle mod) → corpo → stato riletto dal feed (solo
// a partita ferma) → login → pagina Mod, che deve confermare partita ferma, mod presenti, nessun blocco di GIANTS e
// stato di partenza giusto → comando → rilettura della pagina finché mostra il risultato (D-117: il `303` di
// GIANTS arriva a qualunque `POST`, eseguito o no). La risposta di successo porta l'elenco riletto.
// L'attesa di 60 s parte dopo ogni contatto con GIANTS, tranne quando la pagina fa rifiutare l'azione prima
// dell'invio (nulla è cambiato e l'elenco si rilegge senza attesa). Nessun tentativo automatico (D-112).
// Password e cookie non escono mai: il client dà errori a testo fisso e redact() è una seconda protezione (P-04).
import type { ModsPage } from '../core/giants/parse-mods-page';
import { SavegameParseError, parseSavegame } from '../core/savegame/parse-savegame';
import type {
  InstalledMod,
  InstalledModsResponse,
  ModHubCatalogResponse,
  ModInfo,
  ModInstallResponse,
  ModsActionResponse,
} from '../shared/api-types';
import {
  MAX_MODS_PER_ACTION,
  MODHUB_ID_PATTERN,
  MOD_FILE_PATTERN,
  isModActionAllowed,
  modActionRefusal,
  type ModAction,
} from '../shared/commands';
import { MOD_COOLDOWN, cooldownCookie } from './auth/cooldown';
import { readState } from './command-handler';
import { loadConfig, type Config } from './config';
import { guardCommand, guardRead } from './guards';
import { apiHeaders, errorResponse, internalErrorResponse, jsonResponse, redact } from './http';
import { FeedError, fetchSavegame } from './sources/feed';
import {
  GiantsControlError,
  activateMods,
  deactivateMods,
  deleteMod,
  installFromModHub,
  type CommandReceipt,
} from './sources/giants-control';
import {
  GiantsWebError,
  login,
  modHubPage,
  modsPage,
  type GiantsSession,
  type ModHubPage,
} from './sources/giants-web';

/**
 * Dopo l'azione si rilegge la pagina Mod: subito, come fa il browser dopo il `303`, e poi dopo queste attese
 * (in ms), finché non mostra il risultato. Nessuna lettura parte oltre `VERIFY_BUDGET_MS` dall'invio; una
 * lettura dura al massimo `GIANTS_MODS_TIMEOUT_MS`.
 */
const VERIFY_WAITS_MS: readonly number[] = [0, 3000, 5000];
const VERIFY_BUDGET_MS = 15_000;

/** Il corpo di una richiesta è un oggetto con al massimo cinque nomi di file: sopra questa lunghezza non è valido. */
const MAX_BODY_CHARS = 2048;

const ACTIONS: readonly ModAction[] = ['activate', 'deactivate', 'delete'];
const ROUTE = /^\/api\/mods\/([a-z]+)\/?$/;

/** A che punto è l'operazione quando succede un errore: `read` = si legge soltanto; `before` = nulla è partito; `sent` = inviata. */
type Stage = 'read' | 'before' | 'sent';

/**
 * Sceglie la rotta dall'indirizzo: `GET installed`, `GET catalog` e `POST activate|deactivate|delete|install`;
 * altro `404`.
 */
export function handleModsRoute(request: Request): Promise<Response> {
  const route = ROUTE.exec(new URL(request.url).pathname)?.[1];
  if (route === 'installed') return handleInstalledMods(request);
  if (route === 'catalog') return handleModHubCatalog(request);
  if (route === 'install') return handleModInstall(request);
  const action = ACTIONS.find((candidate) => candidate === route);
  if (action !== undefined) return handleModAction(request, action);
  return Promise.resolve(new Response(null, { status: 404, headers: apiHeaders() }));
}

// --- Elenco -----------------------------------------------------------------------------------

/**
 * `GET /api/mods/installed`: tutte le mod del server, attive e non, con i blocchi di GIANTS, e i nomi delle mod
 * del salvataggio. Solo lettura: sessione valida e solo in Production (contatta GIANTS), senza attesa di 60 s e
 * senza leggere il feed. Funziona anche a partita accesa: lo stato lo mostrano le altre schermate (R-45).
 */
export async function handleInstalledMods(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const guard = guardRead(request, config);
    if (!guard.ok) return guard.response;
    const session = await login(config);
    const [page, savegameMods] = await Promise.all([
      modsPage(config, session),
      readSavegameNames(config),
    ]);
    const body: InstalledModsResponse = {
      checkedAt: new Date().toISOString(),
      mods: [...page.mods],
      savegameMods,
    };
    return jsonResponse(body);
  } catch (error) {
    if (config !== undefined && isGiantsError(error)) {
      return giantsErrorResponse(error, config, 'read');
    }
    return internalErrorResponse(error, config);
  }
}

/** Categoria e pagina del catalogo: numeri positivi, come li accetta `modHubPage`; senza, «All» e la prima pagina. */
const CATEGORY_PARAM = /^[1-9]\d?$/;
const PAGE_PARAM = /^[1-9]\d{0,3}$/;

/**
 * `GET /api/mods/catalog?category=<n>&page=<n>` (R-45, D-120): una pagina del catalogo ModHub di GIANTS, 250 mod, e i
 * file già sul server. Solo lettura, come l'elenco: sessione valida e solo in Production, senza attesa di 60 s,
 * senza feed. Una sola lettura della pagina Mod dà tutto. Parametri fuori misura: `400 INVALID_REQUEST`.
 */
export async function handleModHubCatalog(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const guard = guardRead(request, config);
    if (!guard.ok) return guard.response;
    const params = new URL(request.url).searchParams;
    const category = readNumber(params, 'category', CATEGORY_PARAM);
    const page = readNumber(params, 'page', PAGE_PARAM);
    if (category === null || page === null) return errorResponse('INVALID_REQUEST');
    const session = await login(config);
    const { read, reads } = await readCatalog(config, session, category, page);
    return catalogResponse(read, category ?? 1, page ?? 1, reads);
  } catch (error) {
    if (config !== undefined && isGiantsError(error)) {
      return giantsErrorResponse(error, config, 'read');
    }
    return internalErrorResponse(error, config);
  }
}

/**
 * Se GIANTS risponde con la sezione vuota («No new mods are available…») si rilegge nella stessa sessione dopo
 * queste attese (in ms): la lista potrebbe riempirsi con la prima richiesta (D-126). Nessuna rilettura parte
 * oltre `CATALOG_RETRY_BUDGET_MS` dalla prima lettura; una lettura dura al massimo `GIANTS_MODS_TIMEOUT_MS`.
 */
const CATALOG_RETRY_WAITS_MS: readonly number[] = [3000, 3000];
const CATALOG_RETRY_BUDGET_MS = 20_000;

/**
 * Legge la pagina del catalogo come la chiede il browser (D-126): `category` e `page` solo se diversi da 1, perché
 * la prima pagina di «All» è `mods.html?lang=en`. Con la sezione vuota rilegge; `reads` sono le letture fatte.
 */
async function readCatalog(
  config: Config,
  session: GiantsSession,
  category: number | undefined,
  page: number | undefined,
): Promise<{ read: ModHubPage; reads: number }> {
  const query = {
    ...(category === undefined || category === 1 ? {} : { category }),
    ...(page === undefined || page === 1 ? {} : { page }),
  };
  const started = Date.now();
  let read = await modHubPage(config, session, query);
  let reads = 1;
  for (const wait of CATALOG_RETRY_WAITS_MS) {
    if (read.gap !== 'GIANTS_EMPTY' || Date.now() - started > CATALOG_RETRY_BUDGET_MS) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    read = await modHubPage(config, session, query);
    reads += 1;
  }
  return { read, reads };
}

/** La risposta del catalogo; senza catalogo GIANTS è stato solo letto e nulla è cambiato (D-123, D-125). */
function catalogResponse(
  read: ModHubPage,
  category: number,
  page: number,
  reads: number,
): Response {
  const { catalog } = read;
  if (catalog === null) {
    const times = reads === 1 ? 'una volta' : `${String(reads)} volte`;
    return errorResponse('STATE_CONFLICT', {
      message:
        read.gap === 'GIANTS_EMPTY'
          ? `GIANTS non elenca nessuna mod nel catalogo ModHub: la sua pagina, letta ${times}, dice sempre «No new mods are available at the moment». Riprova più tardi.`
          : 'La partita è accesa e la pagina delle mod del server non mostra il catalogo ModHub. Ferma la partita e riprova.',
    });
  }
  const body: ModHubCatalogResponse = {
    checkedAt: new Date().toISOString(),
    category,
    page,
    from: catalog.from,
    to: catalog.to,
    total: catalog.total,
    categories: [...catalog.categories],
    entries: [...catalog.entries],
    installedFiles: read.mods.mods.map((mod) => mod.file),
  };
  return jsonResponse(body);
}

/** Il nome tecnico di una mod: il file senza `.zip`, come lo scrivono il feed e il salvataggio. */
const ZIP_SUFFIX = /\.zip$/i;

/** Le mod e i DLC accesi per il server, come li elenca il feed: stessa forma, `hash` ignoto (D-124). */
function activeModInfos(page: ModsPage): ModInfo[] {
  const mods = page.mods
    .filter((mod) => mod.active)
    .map((mod) => ({
      name: mod.file.replace(ZIP_SUFFIX, ''),
      title: mod.title,
      author: mod.author,
      version: mod.version,
      hash: null,
      isDlc: false,
    }));
  const dlcs = page.dlcs
    .filter((dlc) => dlc.active)
    .map((dlc) => ({
      name: dlc.name,
      title: dlc.title,
      author: dlc.author,
      version: dlc.version,
      hash: null,
      isDlc: true,
    }));
  return [...mods, ...dlcs];
}

/**
 * Le mod attive lette dalla pagina Mod di GIANTS, per l'Elenco a partita ferma, quando il feed è vuoto (R-30,
 * D-124). Solo lettura: login e pagina Mod, senza attesa di 60 s. Un errore di GIANTS è un errore dell'Elenco
 * (la risposta già pronta), non una lista vuota (P-09).
 */
export async function activeModsFromGiants(config: Config): Promise<ModInfo[] | Response> {
  try {
    const session = await login(config);
    return activeModInfos(await modsPage(config, session));
  } catch (error) {
    if (isGiantsError(error)) return giantsErrorResponse(error, config, 'read');
    return internalErrorResponse(error, config);
  }
}

// Un parametro facoltativo: `undefined` se manca, `null` se c'è ma non ha la forma attesa o è ripetuto
function readNumber(
  params: URLSearchParams,
  name: string,
  pattern: RegExp,
): number | undefined | null {
  const values = params.getAll(name);
  if (values.length === 0) return undefined;
  const [value = ''] = values;
  return values.length === 1 && pattern.test(value) ? Number(value) : null;
}

/**
 * I nomi tecnici delle mod del salvataggio (senza `.zip`), o `null` se non si legge: l'elenco esce lo stesso e il
 * dialogo non può segnare le mod usate (P-09). Non rifiuta mai. DLC esclusi: non sono file che si gestiscono.
 */
async function readSavegameNames(config: Config): Promise<string[] | null> {
  try {
    const savegame = parseSavegame(await fetchSavegame(config));
    return savegame.mods.filter((mod) => !mod.isDlc).map((mod) => mod.name);
  } catch (error) {
    // Solo i messaggi dei nostri errori tipizzati, senza indirizzo, codice né testo del salvataggio (P-04, P-06)
    const known = error instanceof FeedError || error instanceof SavegameParseError;
    console.error(redact(`Salvataggio: ${known ? error.message : 'errore imprevisto'}`, config));
    return null;
  }
}

// --- Azioni -----------------------------------------------------------------------------------

/** Una risposta e se l'attesa di 60 s deve partire: sì dopo ogni contatto con GIANTS, no se nulla è cambiato. */
interface Outcome {
  readonly response: Response;
  readonly cooldown: boolean;
}

/** `POST /api/mods/activate|deactivate|delete` con corpo `{ files: [...] }` (da 1 a 5) o, per delete, `{ file }`. */
export async function handleModAction(request: Request, action: ModAction): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const guard = guardCommand(request, config, process.env, Date.now(), MOD_COOLDOWN);
    if (!guard.ok) return guard.response;
    const files = await readFiles(request, action);
    if (files === null) return errorResponse('INVALID_REQUEST');
    const state = await readState(config);
    if (state instanceof Response) return state;
    if (!isModActionAllowed(state)) {
      return errorResponse('STATE_CONFLICT', { message: modActionRefusal(state) });
    }
    return withCooldown(await runAction(action, files, config), config);
  } catch (error) {
    // Env mancanti o altro prima di contattare GIANTS: 500 INTERNAL, senza attesa
    return internalErrorResponse(error, config);
  }
}

/**
 * `POST /api/mods/install` con corpo `{ id }` (R-45, D-120): installa da ModHub la mod con quel numero. Stesse
 * protezioni e stesso flusso delle azioni sulle mod, ma l'esito si cerca tra i file nuovi dell'elenco riletto: se
 * non ce ne sono ancora la risposta è `200` con `added` vuoto, non un errore (il download può durare più delle letture).
 */
export async function handleModInstall(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const guard = guardCommand(request, config, process.env, Date.now(), MOD_COOLDOWN);
    if (!guard.ok) return guard.response;
    const id = await readId(request);
    if (id === null) return errorResponse('INVALID_REQUEST');
    const state = await readState(config);
    if (state instanceof Response) return state;
    if (!isModActionAllowed(state)) {
      return errorResponse('STATE_CONFLICT', { message: modActionRefusal(state) });
    }
    return withCooldown(await runInstall(id, config), config);
  } catch (error) {
    return internalErrorResponse(error, config);
  }
}

// Dopo ogni contatto con GIANTS parte l'attesa di 60 s
function withCooldown({ response, cooldown }: Outcome, config: Config): Response {
  if (cooldown) {
    response.headers.append(
      'Set-Cookie',
      cooldownCookie(config.sessionSecret, Date.now(), MOD_COOLDOWN),
    );
  }
  return response;
}

/** Il corpo `{ id }`: un solo campo, una stringa con un numero valido (`MODHUB_ID_PATTERN`). Altro è `null`. */
async function readId(request: Request): Promise<string | null> {
  let value: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) return null;
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const id = body['id'];
  return Object.keys(body).length === 1 && typeof id === 'string' && MODHUB_ID_PATTERN.test(id)
    ? id
    : null;
}

/**
 * I file del corpo: da 1 a 5 nomi diversi e validi (`MOD_FILE_PATTERN`) per Attiva e Disattiva, uno solo per
 * Elimina. Altro (corpo illeggibile, campi in più, nomi con `/` o senza `.zip`) è `null`: non si contatta GIANTS.
 */
async function readFiles(request: Request, action: ModAction): Promise<string[] | null> {
  let value: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) return null;
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).length !== 1) return null;
  const given = action === 'delete' ? [body['file']] : body['files'];
  const files: unknown[] | null = Array.isArray(given)
    ? given
    : action === 'delete'
      ? [given]
      : null;
  const max = action === 'delete' ? 1 : MAX_MODS_PER_ACTION;
  if (files === null || files.length < 1 || files.length > max) return null;
  const valid = files.every(
    (file): file is string => typeof file === 'string' && MOD_FILE_PATTERN.test(file),
  );
  return valid && new Set(files).size === files.length ? files : null;
}

/**
 * Login, pagina Mod, controlli, comando e verifica, in questo ordine (§6.5). Non rifiuta mai: ogni errore diventa
 * una risposta. `stage` dice se il comando è già partito: prima un errore vuol dire che non è cambiato nulla e lo
 * si scrive; dopo, non si sa (P-09).
 */
async function runAction(action: ModAction, files: string[], config: Config): Promise<Outcome> {
  let stage: Stage = 'before';
  try {
    const session = await login(config);
    const page = await modsPage(config, session);
    const refusal = refusalFor(action, files, page);
    // La pagina ha fatto rifiutare l'azione: GIANTS è stato solo letto, come per l'elenco, e nulla è cambiato
    if (refusal !== null) {
      return { response: errorResponse('STATE_CONFLICT', { message: refusal }), cooldown: false };
    }
    stage = 'sent';
    const receipt = await send(action, files, page, config, session);
    return { response: await verified(action, files, receipt, config, session), cooldown: true };
  } catch (error) {
    const response = isGiantsError(error)
      ? giantsErrorResponse(error, config, stage)
      : internalErrorResponse(error, config);
    return { response, cooldown: true };
  }
}

/**
 * Login, pagina Mod, comando e verifica per Installa (§6.5, D-120). Come `runAction`, non rifiuta mai. La pagina
 * Mod prima dell'invio dice se la partita è davvero ferma e quali file ci sono già: dopo, quelli in più sono la mod.
 */
async function runInstall(id: string, config: Config): Promise<Outcome> {
  let stage: Stage = 'before';
  try {
    const session = await login(config);
    const page = await modsPage(config, session);
    // La pagina dice che la partita è accesa: GIANTS è stato solo letto e nulla è cambiato
    if (page.serverOnline) {
      return {
        response: errorResponse('STATE_CONFLICT', {
          message:
            'La partita risulta accesa: le mod si cambiano a partita ferma. Nessuna modifica fatta.',
        }),
        cooldown: false,
      };
    }
    const before = new Set(page.mods.map((mod) => mod.file));
    stage = 'sent';
    const receipt = await installFromModHub(config, session, id);
    return { response: await verifiedInstall(before, receipt, config, session), cooldown: true };
  } catch (error) {
    const response = isGiantsError(error)
      ? giantsErrorResponse(error, config, stage)
      : internalErrorResponse(error, config);
    return { response, cooldown: true };
  }
}

/**
 * Rilegge la pagina Mod come per le altre azioni e cerca i file che prima non c'erano. Con file nuovi: `200` con
 * l'elenco e `added`. Senza, ma con l'elenco riletto: `200` con `added` vuoto, perché GIANTS può non aver finito di
 * scaricare e il sito non sa se l'id esiste (D-120). Se nessuna rilettura riesce, `COMMAND_FAILED`.
 */
async function verifiedInstall(
  before: ReadonlySet<string>,
  receipt: CommandReceipt,
  config: Config,
  session: GiantsSession,
): Promise<Response> {
  const seen: string[] = [];
  const startedAt = Date.now();
  let last: ModsPage | null = null;
  for (const wait of VERIFY_WAITS_MS) {
    if (wait > 0) {
      if (Date.now() - startedAt + wait > VERIFY_BUDGET_MS) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    const page = await readPage(config, session);
    if (page === null) {
      seen.push('illeggibile');
      continue;
    }
    last = page;
    const added = page.mods.map((mod) => mod.file).filter((file) => !before.has(file));
    seen.push(`${String(added.length)} nuove`);
    if (added.length > 0) {
      logReceipt('install', receipt, 1, seen);
      return jsonResponse(installBody(page, added));
    }
  }
  logReceipt('install', receipt, 1, seen);
  if (last === null) {
    return errorResponse('COMMAND_FAILED', {
      message:
        "GIANTS ha risposto, ma non sono riuscito a rileggere l'elenco per controllare. Aggiorna l'elenco: se la mod non c'è, riprova.",
    });
  }
  return jsonResponse(installBody(last, []));
}

function installBody(page: ModsPage, added: string[]): ModInstallResponse {
  return { checkedAt: new Date().toISOString(), mods: [...page.mods], added };
}

/** Perché la pagina Mod non permette l'azione (in italiano, con «Nessuna modifica fatta»), o `null` se si può. */
function refusalFor(action: ModAction, files: readonly string[], page: ModsPage): string | null {
  if (page.serverOnline) {
    return 'La partita risulta accesa: le mod si cambiano a partita ferma. Nessuna modifica fatta.';
  }
  const byFile = new Map(page.mods.map((mod) => [mod.file, mod]));
  const found = files.map((file) => byFile.get(file));
  const mods = found.filter((mod): mod is InstalledMod => mod !== undefined);
  if (mods.length !== files.length) {
    return `${plural(files.length - mods.length, 'La mod non è più sul server', 'Alcune mod non sono più sul server')}: aggiorna l'elenco. Nessuna modifica fatta.`;
  }
  // GIANTS toglie il pulsante quando altre mod attive ne hanno bisogno (R-45): non lo si aggira
  const blocked = action === 'activate' ? [] : mods.filter((mod) => mod.neededBy !== null);
  if (blocked.length > 0) {
    const verb = action === 'delete' ? 'eliminare' : 'disattivare';
    return `Non si può ${verb} ${names(blocked)}: altre mod attive ${plural(blocked.length, 'la richiedono', 'le richiedono')}. Nessuna modifica fatta.`;
  }
  const already = mods.filter((mod) =>
    action === 'activate' ? mod.active : action === 'deactivate' && !mod.active,
  );
  if (already.length > 0) {
    const state = action === 'activate' ? 'attive' : 'non attive';
    return `${names(already)} ${plural(already.length, 'risulta già', 'risultano già')} ${state}: aggiorna l'elenco. Nessuna modifica fatta.`;
  }
  return null;
}

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

// Fino a tre nomi senza `.zip`, poi «…»: bastano a riconoscere le mod
function names(mods: readonly InstalledMod[]): string {
  const shown = mods.slice(0, 3).map((mod) => mod.file.replace(/\.zip$/, ''));
  return `${shown.join(', ')}${mods.length > 3 ? ', …' : ''}`;
}

function send(
  action: ModAction,
  files: readonly string[],
  page: ModsPage,
  config: Config,
  session: GiantsSession,
): Promise<CommandReceipt> {
  switch (action) {
    case 'activate':
      return activateMods(config, session, files);
    case 'deactivate':
      return deactivateMods(config, session, files);
    case 'delete': {
      const [file = ''] = files;
      // Il pulsante cambia nome se la mod è attiva: lo dice la pagina appena letta, che l'ha trovata (`refusalFor`)
      return deleteMod(
        config,
        session,
        file,
        page.mods.find((mod) => mod.file === file)?.active ?? false,
      );
    }
  }
}

/** Quante delle mod chieste mostrano il risultato voluto nella pagina letta. */
function doneCount(action: ModAction, files: readonly string[], page: ModsPage): number {
  const byFile = new Map(page.mods.map((mod) => [mod.file, mod]));
  return files.filter((file) => {
    const mod = byFile.get(file);
    switch (action) {
      case 'activate':
        return mod?.active === true;
      case 'deactivate':
        return mod !== undefined && !mod.active;
      case 'delete':
        return mod === undefined;
    }
  }).length;
}

/**
 * Rilegge la pagina Mod finché mostra il risultato: 200 con l'elenco riletto se lo mostra, altrimenti
 * `COMMAND_FAILED` che dice quanto è stato eseguito. Un errore di lettura vale «non ancora».
 */
async function verified(
  action: ModAction,
  files: readonly string[],
  receipt: CommandReceipt,
  config: Config,
  session: GiantsSession,
): Promise<Response> {
  const seen: string[] = [];
  const startedAt = Date.now();
  let last: ModsPage | null = null;
  let done = 0;
  for (const wait of VERIFY_WAITS_MS) {
    if (wait > 0) {
      if (Date.now() - startedAt + wait > VERIFY_BUDGET_MS) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    const page = await readPage(config, session);
    if (page === null) {
      seen.push('illeggibile');
      continue;
    }
    last = page;
    done = doneCount(action, files, page);
    seen.push(`${String(done)} su ${String(files.length)}`);
    if (done === files.length) {
      logReceipt(action, receipt, files.length, seen);
      const body: ModsActionResponse = {
        checkedAt: new Date().toISOString(),
        mods: [...page.mods],
      };
      return jsonResponse(body);
    }
  }
  logReceipt(action, receipt, files.length, seen);
  return errorResponse('COMMAND_FAILED', {
    message: failureText(action, files.length, last, done),
  });
}

/** La pagina Mod adesso; `null` se non si riesce a leggerla. */
async function readPage(config: Config, session: GiantsSession): Promise<ModsPage | null> {
  try {
    return await modsPage(config, session);
  } catch (error) {
    if (error instanceof GiantsWebError) return null;
    throw error;
  }
}

// Cosa è successo e cosa fare ora: la risposta di GIANTS non basta a dire se l'azione è arrivata tardi o è stata ignorata
function failureText(
  action: ModAction,
  total: number,
  last: ModsPage | null,
  done: number,
): string {
  if (last === null) {
    return "GIANTS ha risposto, ma non sono riuscito a rileggere l'elenco per controllare. Aggiorna l'elenco: se non è cambiato, riprova.";
  }
  const result = { activate: 'attivate', deactivate: 'disattivate', delete: 'eliminate' }[action];
  if (done > 0) {
    return `GIANTS ha eseguito solo ${String(done)} mod su ${String(total)} (${result}). Aggiorna l'elenco e rifai l'azione per le altre.`;
  }
  const still = {
    activate: 'ancora non attive',
    deactivate: 'ancora attive',
    delete: 'ancora sul server',
  }[action];
  return `GIANTS ha risposto, ma ${plural(total, 'la mod risulta', 'le mod risultano')} ${still}. Aspetta un minuto e aggiorna l'elenco: se non è cambiato, riprova.`;
}

/**
 * Una riga nel log della funzione per ogni azione: stato HTTP e percorso del rimando di GIANTS, quante mod e cosa
 * ha mostrato la pagina nelle letture. Solo numeri e parole fisse: nessun indirizzo, utente, password, cookie né
 * nome di mod (P-04). Serve a capire cosa risponde GIANTS quando un'azione non ha effetto (D-117).
 */
function logReceipt(
  action: ModAction | 'install',
  receipt: CommandReceipt,
  count: number,
  seen: readonly string[],
): void {
  const redirect = receipt.redirectPath === null ? '' : ` verso ${receipt.redirectPath}`;
  const xStatus = receipt.xStatus === null ? ', senza x-status' : `, x-status ${receipt.xStatus}`;
  const pages = seen.length === 0 ? '' : `; pagina nelle letture: ${seen.join(', ')}`;
  console.info(
    `Mod ${action} (${String(count)}): GIANTS ha risposto con lo stato HTTP ${String(receipt.status)}${redirect}${xStatus}${pages}`,
  );
}

// --- Errori -----------------------------------------------------------------------------------

function isGiantsError(error: unknown): error is GiantsWebError | GiantsControlError {
  return error instanceof GiantsWebError || error instanceof GiantsControlError;
}

/** «Testo: nessuna modifica fatta.»; in sola lettura non c'è nulla da modificare e resta «Testo.». */
function notDone(base: string, stage: Stage, retry = false): string {
  return `${base}${stage === 'read' ? '' : ': nessuna modifica fatta'}.${retry ? ' Riprova tra poco.' : ''}`;
}

/** Errore del client GIANTS → errore dell'API (§3.2, §6.5). */
function giantsErrorResponse(
  error: GiantsWebError | GiantsControlError,
  config: Config,
  stage: Stage,
): Response {
  // Il messaggio ha solo testi fissi, senza indirizzo, utente, password né cookie; redact è una seconda protezione (P-04)
  console.error(redact(`Mod: ${error.message}`, config));
  switch (error.reason) {
    case 'LOGIN_FAILED':
      return errorResponse('GIANTS_LOGIN_FAILED');
    case 'TIMEOUT':
      // Dopo l'invio l'azione può essere partita prima dello scadere del tempo: lo si dice (P-09)
      return errorResponse('TIMEOUT', {
        message:
          stage === 'sent'
            ? "Il server non ha risposto in tempo: la modifica potrebbe essere stata eseguita lo stesso. Aggiorna l'elenco prima di riprovare."
            : notDone('Il server non ha risposto in tempo', stage, true),
      });
    // Una richiesta fuori dalla lista chiusa è un errore del sito, non di GIANTS: non parte mai (P-12)
    case 'FORBIDDEN_REQUEST':
      return internalErrorResponse(error, config);
    case 'UNEXPECTED_PAGE':
    case 'UNEXPECTED_FORM':
    case 'TOO_LARGE': {
      // Il motivo viene dal parser (testi fissi, numeri e al più un estratto ripulito): aiuta a capire cosa manca
      // senza i log di Vercel (D-123); `redact` è una seconda protezione per indirizzi e codici (P-04)
      const detail =
        error instanceof GiantsWebError && error.detail !== null
          ? ` (${redact(error.detail, config)})`
          : '';
      return errorResponse('COMMAND_FAILED', {
        message: notDone(`La pagina delle mod del server non ha il formato atteso${detail}`, stage),
      });
    }
    default:
      return errorResponse('COMMAND_FAILED', {
        message:
          stage === 'sent'
            ? "Il server ha risposto in modo inatteso: la modifica potrebbe non essere stata eseguita. Aggiorna l'elenco prima di riprovare."
            : notDone("Non sono riuscito a leggere l'elenco delle mod dal server", stage, true),
      });
  }
}
