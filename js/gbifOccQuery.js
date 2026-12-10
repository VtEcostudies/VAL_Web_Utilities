/*
    One way to ask GBIF "how many occurrences, and broken down how?"

    Every occurrence number in the explorers - a species-list row, a stats tile, a phenology chart,
    a CSV column - was the same question asked five different ways, each file rebuilding the same
    URLs, awaiting the same fetches, summing the same totals and merging the same facet buckets.
    That duplication is where the bugs lived: the 429-as-data bug had to be fixed in six places
    because the fetch was written six times.

    So there is one primitive here, and everything else is a thin wrapper over it.

    A query has three parts:

      scope   - WHERE to look. An atlas's rootPredicate expands to several http queries (Vermont is
                three: a gadm boundary plus two spellings of stateProvince for records with no
                coordinates), and their counts are summed. Callers with their own scope pass it.
      search  - WHAT to narrow to. `taxonKey=5` or `scientificName=Danaus plexippus`, or nothing.
      facet   - HOW to break the answer down. 'taxonKey', 'year', 'month', 'recordedBy', or nothing
                for a plain total.

    Returns {total, counts, queries, missed, complete, uncertain}:

      total     - a number, or null if any scope query went unanswered. Never a partial sum dressed
                  as a whole one, and never NaN.
      counts    - {facetValue: count} merged across the scope queries. {} when no facet was asked for.
      queries   - the first-page URL of each scope query, for the "(Error)" links and for debugging.
      missed    - how many scope queries did not answer.
      complete  - false when GBIF had more facet values than it will page to (see Facet paging below):
                  a value absent from counts may still have records.
      uncertain - facet values whose count is only a floor, because a truncated scope query did not
                  reach them. [] when complete.

    Answers are cached for the day, keyed on the URLs themselves - so anything that changes the
    answer changes the key, and nothing else has to be remembered. See gbifCache.js for the daily
    expiry and the reload-means-refresh rule, and gbifFetch.js for rate-limit handling.
*/
import { gbifFetchJson } from "./gbifFetch.js";
import { cacheThrough } from "./gbifCache.js";

const gbifApi = "https://api.gbif.org/v1";

/*
    When the search IS a taxon, the atlas's own taxon filters must come out of the scope queries.
    GBIF reads duplicate http params as ORs, so leaving both in widens the search instead of
    narrowing it - asking for "this one species OR the whole atlas" and getting the whole atlas.

    predicateToQueries takes the field names to drop as a single string and matches with .includes,
    or the boolean true to drop taxonKey and scientificName both. The old callers built that string
    by adding `false` to it and relying on "falsescientificName" still containing "scientificName";
    this says the same thing on purpose.
*/
function scopeFromConfig(fileConfig, search, dropScopeTaxa) {
    if (!fileConfig || !fileConfig.predicateToQueries) {return [];}
    let drop = dropScopeTaxa ? true : '';
    if (!dropScopeTaxa && search) {
        if (search.includes('taxonKey')) {drop += 'taxonKey';}
        if (search.includes('scientificName')) {drop += 'scientificName';}
    }
    return fileConfig.predicateToQueries(fileConfig.dataConfig.rootPredicate, drop ? drop : false);
}

/*
    Facet paging. Since 2026-12 GBIF returns at most 1000 buckets per facet request, whatever
    facetLimit asks for, and refuses a facetOffset above 10000 - so one query yields at most 11,000
    buckets. Until then one facetLimit=1199999 request returned everything, and the explorers were
    written for that: every facet here was silently cut to its top 1000.

    Paging recovers everything up to the ceiling. Past it a query's answer is incomplete, and an
    incomplete facet is worse than a missing one once scope queries are summed: a key in one query's
    top buckets but not another's gets a partial, NON-ZERO count that looks exactly like a real one.
    So every answer says whether it is complete, and lists the keys whose counts are partial
    (uncertain). occCountForListTaxon re-asks GBIF for any taxon whose count is uncertain.

    eventDate is the one facet that routinely outgrows the ceiling (a common Vermont species has more
    than 11,000 distinct dates), and the one that can be completed cheaply - see fetchByYear.
*/
const FACET_PAGE = 1000;         //GBIF's most buckets per request
const FACET_MAX_OFFSET = 10000;  //GBIF's largest facetOffset
/*
    Pages after the first are fetched one at a time, and year ranges one after another. GBIF's rate limit is
    a burst budget (see gbifFetch.js), and a page load already fires many queries at once: requesting 4 pages
    together drained it, so live pages showed counts as unavailable (2026-12-10). Each query's first page still
    goes out with the others, so a facet that fits one page - most of them - is no slower.
*/
const FACET_BATCH = 1;           //pages requested together after the first
const DATES_PER_YEAR = 400;      //most eventDate buckets one year can produce: 366 days, plus the year-only and range values GBIF also returns

//facet accepts 'taxonKey' or ['taxonKey'] - the explorers pass both - and '' or [] for no facet.
//facetArgs may or may not lead with '&'; callers differ, and both should mean the same thing.
//facetLimit is read out of facetArgs and enforced by paging; GBIF's own default is 10 when none is given.
function facetParts(facet, facetArgs) {
    const name = String(facet ? facet : '');
    const args = String(facetArgs ? facetArgs : '').split('&').filter(a => a);
    const lim = args.find(a => a.startsWith('facetLimit='));
    const limit = lim ? Number(lim.split('=')[1]) : 10;
    const rest = args.filter(a => !a.startsWith('facetLimit=') && !a.startsWith('facetOffset=')).join('&');
    return {name: name, limit: (Number.isFinite(limit) && limit > 0) ? limit : 10, rest: rest};
}

//One unencoded query per scope query: scope and search, no facet.
function buildRoots(scope, search) {
    return scope.map(qry => `${gbifApi}/occurrence/search?limit=0&${qry}${search ? `&${search}` : ''}`);
}

function facetUrl(root, facet, offset = 0) {
    if (!facet.name) {return encodeURI(root);}
    let url = `${root}&facet=${facet.name}`;
    if (facet.rest) {url += `&${facet.rest}`;}
    return encodeURI(`${url}&facetLimit=${Math.min(facet.limit, FACET_PAGE)}&facetOffset=${offset}`);
}

const bucketsOf = json => (json.facets && json.facets[0]) ? json.facets[0].counts : [];

/*
    Neighbouring facet pages disagree about the order near the line between them, so plain offset paging
    returns a few values twice and skips as many: measured on Vermont's taxonKey facet, 6 values doubled
    across 11 pages, each sitting within 6 places of a page boundary. Summing the doubles inflated their
    counts, and the skipped values vanished even from facets that looked complete. So pages overlap by
    FACET_OVERLAP places and each value is kept once: a disagreement at one page's edge lies well inside
    the next page.
*/
const FACET_OVERLAP = 100;

/*
    One scope query, all its facet pages. Throws if GBIF refuses any page: half a facet is not an answer.
    truncated means the last page came back full - GBIF has more than it will page to, or than the
    caller's facetLimit asked for - so a value missing from buckets may still have records here.
*/
async function fetchPaged(root, facet) {
    const size = Math.min(facet.limit, FACET_PAGE);
    const step = size > FACET_OVERLAP ? size - FACET_OVERLAP : size;
    const first = await gbifFetchJson(facetUrl(root, facet, 0));
    //A refused request has no count. Letting undefined into the sum is what produced NaN.
    if (!Number.isFinite(first.count)) {throw new Error(`no count in answer from ${facetUrl(root, facet, 0)}`);}
    const seen = new Map();
    const keep = page => {for (const b of bucketsOf(page)) {if (!seen.has(b.name)) {seen.set(b.name, b);}}};
    keep(first);
    let full = Boolean(facet.name) && bucketsOf(first).length == size;
    let last = 0; //offset of the last page read
    const next = o => (o + step > FACET_MAX_OFFSET && o < FACET_MAX_OFFSET) ? FACET_MAX_OFFSET : o + step; //finish exactly at the ceiling
    while (full && last + size < facet.limit && last < FACET_MAX_OFFSET) {
        const offsets = [];
        for (let o = next(last); offsets.length < FACET_BATCH && o <= FACET_MAX_OFFSET && o < facet.limit; o = next(o)) {
            offsets.push(o);
            if (o == FACET_MAX_OFFSET) {break;}
        }
        const pages = await Promise.all(offsets.map(o => gbifFetchJson(facetUrl(root, facet, o))));
        for (const [i, page] of pages.entries()) {
            if (!full) {break;} //everything after a short page is empty
            keep(page);
            full = bucketsOf(page).length == size;
            last = offsets[i];
        }
    }
    let buckets = [...seen.values()];
    if (buckets.length > facet.limit) {buckets = buckets.slice(0, facet.limit);} //overlap can carry a few past the caller's limit
    return {count: first.count, buckets: buckets, truncated: full};
}

/*
    An eventDate facet too big for the ceiling, completed by splitting the query into year ranges.
    Every record with an eventDate has a year, and each record falls in exactly one year, so per-date
    counts summed across the ranges are exact - nothing is lost and nothing counted twice. A year
    facet sizes the ranges so that no range can reach the ceiling.
*/
async function fetchByYear(root, facet, count) {
    const years = await fetchPaged(root, {name: 'year', limit: FACET_PAGE, rest: ''});
    const sorted = years.buckets.map(b => ({year: Number(b.name), est: Math.min(Number(b.count), DATES_PER_YEAR)})).sort((a, b) => a.year - b.year);
    const ranges = [];
    let cur = null;
    for (const y of sorted) {
        if (cur && cur.est + y.est <= FACET_MAX_OFFSET) {cur.to = y.year; cur.est += y.est;}
        else {cur = {from: y.year, to: y.year, est: y.est}; ranges.push(cur);}
    }
    const parts = [];
    for (const r of ranges) {parts.push(await fetchPaged(`${root}&year=${r.from},${r.to}`, facet));} //one range at a time: see FACET_BATCH
    const merged = {};
    for (const part of parts) {
        for (const b of part.buckets) {merged[b.name] = (merged[b.name] ? merged[b.name] : 0) + Number(b.count);}
    }
    console.log(`gbifOccQuery: ${facet.name} facet split into ${ranges.length} year ranges to get past GBIF's ${FACET_MAX_OFFSET + FACET_PAGE}-bucket ceiling`);
    return {count: count, buckets: Object.entries(merged).map(([name, cnt]) => ({name: name, count: cnt})),
            truncated: years.truncated || parts.some(p => p.truncated)};
}

async function fetchScopeQuery(root, facet) {
    const res = await fetchPaged(root, facet);
    if (res.truncated && 'eventDate' == facet.name && facet.limit > FACET_MAX_OFFSET + FACET_PAGE) {
        return fetchByYear(root, facet, res.count);
    }
    return res;
}

async function runQuery(roots, facet) {
    const answers = await Promise.all(roots.map(async root => {
        try {return await fetchScopeQuery(root, facet);}
        catch (err) {console.log('gbifOccQuery: no answer for', root, err.message); return null;}
    }));
    let total = 0, missed = 0;
    const counts = {};
    const truncated = []; //the bucket names of each scope query that could not be read to the end
    for (const ans of answers) {
        if (!ans) {missed++; continue;}
        total += ans.count;
        for (const b of ans.buckets) {counts[b.name] = (counts[b.name] ? counts[b.name] : 0) + Number(b.count);}
        if (ans.truncated) {truncated.push(new Set(ans.buckets.map(b => b.name)));}
    }
    //A key missing from a truncated query may have records there we could not see: its sum is only a floor.
    const uncertain = truncated.length ? Object.keys(counts).filter(k => truncated.some(seen => !seen.has(k))) : [];
    if (truncated.length) {
        console.log(`gbifOccQuery: ${facet.name} facet incomplete - ${truncated.length} of ${roots.length} scope queries exceed what GBIF will page to; ${uncertain.length} counts are partial`);
    }
    return {total: missed ? null : total, counts: counts, queries: roots.map(root => facetUrl(root, facet, 0)), missed: missed,
            complete: !truncated.length, uncertain: uncertain};
}

/*
    opts: {search, facet, facetArgs, scope, dropScopeTaxa, cache}
      scope         - explicit array of http query strings, instead of the atlas rootPredicate
      dropScopeTaxa - drop the atlas's taxon filters regardless of what search looks like
      cache         - false to force a fresh read
*/
export async function occQuery(fileConfig, opts = {}) {
    const {search = '', facet = '', facetArgs = 'facetLimit=1199999',
           scope = null, dropScopeTaxa = false, cache = true} = opts;
    const where = (scope && scope.length) ? scope : scopeFromConfig(fileConfig, search, dropScopeTaxa);
    if (!where.length) {
        console.log('gbifOccQuery: nothing to query - no scope and no rootPredicate');
        return {total: null, counts:{}, queries:[], missed:0, complete:true, uncertain:[]};
    }
    const fct = facetParts(facet, facetArgs);
    const roots = buildRoots(where, search);
    if (!cache) {return runQuery(roots, fct);}
    return cacheThrough(
        `occ.${fct.limit}.${roots.map(root => facetUrl(root, fct, 0)).join('|')}`, //the URLs and the facetLimit ARE the identity of the answer
        () => runQuery(roots, fct),
        res => Number.isFinite(res.total) //never cache a total built from refused requests
    );
}
