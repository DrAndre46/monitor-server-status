// Lo `User-Agent` del sito verso l'interfaccia GIANTS (D-118, D-126).
// Il log del webserver mostra quello dei browser e niente per `fetch`: questo dice chi siamo e ha il token
// `Mozilla/5.0` che hanno tutti i browser. Sta in un modulo suo perché lo usano sia i comandi sia le letture.

export const GIANTS_USER_AGENT = 'Mozilla/5.0 (compatible; FS25-Monitor)';
