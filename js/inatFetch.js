/*
    A single choke point for iNaturalist API requests (api.inaturalist.org).

    iNat throttles each client to at most 100 requests a minute, and asks for 60 or fewer. The
    species explorer looks up every row in iNat at once - 443 requests for the 434 Vermont bird
    species - so iNat answered the first ~100 and refused the rest. Those rows lost their iNat
    common name and photo, which the species profile, with its single lookup, always showed.

    iNat's refusal (HTTP 429) carries no CORS headers, so the browser hides it: fetch() throws a
    TypeError ('Failed to fetch') instead of returning a response. A TypeError is therefore
    treated as a refusal and retried, the same as a 429 or a 5xx.

    Three things, together:
    - pacing: a token bucket - a burst of BURST requests, then one every REFILL_MS - keeps us
      under iNat's limit in any minute. Rows fill in table order, the first BURST at once.
    - retry with backoff for requests refused anyway (eg. other iNat use from the same address).
    - a daily cache (gbifCache.js), keyed on the URL, so a returning visitor - and the profile
      opened from the list - does not ask again. Only good answers are stored.

    Callers get parsed JSON for an OK response. Anything else throws.
*/
import { cacheThrough } from './gbifCache.js';

const BURST = 40;          //requests allowed at once from a full bucket
const REFILL_MS = 1000;    //then one per second: 40 + 60 = 100 in the first minute, 60 a minute after
const MAX_RETRIES = 4;     //~2s, 4s, 8s, 16s (jittered): iNat's window is a minute long

let tokens = BURST;
let lastRefill = Date.now();
const waiting = [];
let timer = null;

function refill() {
    const now = Date.now();
    const add = Math.floor((now - lastRefill) / REFILL_MS);
    if (add > 0) {
        tokens = Math.min(BURST, tokens + add);
        lastRefill += add * REFILL_MS;
    }
}
function pump() {
    refill();
    while (tokens > 0 && waiting.length) {
        tokens--;
        waiting.shift()();
    }
    if (waiting.length && !timer) {
        timer = setTimeout(() => {timer = null; pump();}, REFILL_MS - (Date.now() - lastRefill));
    }
}
function takeToken() {
    return new Promise(resolve => {waiting.push(resolve); pump();});
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const backoff = attempt => Math.round(Math.pow(2, attempt + 1) * 1000 * (1 + Math.random() / 2));

async function fetchPaced(url) {
    for (let attempt = 0; ; attempt++) {
        await takeToken(); //every attempt, retries included, spends a token
        let res;
        try {
            res = await fetch(url);
        } catch (err) { //network error, or a 429 the browser hid from us
            if (attempt < MAX_RETRIES) {await sleep(backoff(attempt)); continue;}
            throw err;
        }
        if (res.ok) {return res.json();}
        if ((429 == res.status || res.status >= 500) && attempt < MAX_RETRIES) {
            await sleep(backoff(attempt));
            continue;
        }
        throw res;
    }
}

/*
    Fetch an iNat API url and return parsed JSON: from the daily cache, or paced and retried.
    opts.cache false: paced and retried, not cached (eg. a full /taxa/{id} answer is ~70KB).
    opts.trim: reduce the answer to what the caller needs before it is cached and returned;
    opts.name names the trimmed form, so it never shares a cache entry with the full answer.
*/
export async function inatFetchJson(url, opts = {}) {
    const {cache = true, trim = null, name = ''} = opts;
    const get = async () => {const json = await fetchPaced(url); return trim ? trim(json) : json;};
    if (!cache) {return get();}
    return cacheThrough(`inat.${name}${url}`, get, json => !!(json && json.results));
}
