/*
Define here the views and scope of data available to the
  - GBIF data explorer (gbif_data_widget.js)
  - GBIF literature explorer (gbif_lit_widget.js)
  - VAL GBIF species explorer (gbif_species_search.js, gbif_species_results.js)
  - VAL GBIF species search/autocomplete (gbif_species_search.js, gbif_auto_complete.js)
  - VAL GBIF dashboard stats (gbif_data_stats.js)

  The Atlas siteName is passed to this file one of two ways:
  - as an http query parameter: siteName=val
  - as a meta query parameter: import { dataConfig } from '../VAL_Web_Utilities/js/gbifDataConfig.js?siteName=val'
*/
import { getStoredData } from './storedData.js';
import { gbifFetchJson } from './gbifFetch.js';

//get URL search params from calling http route address
const thisUrl = new URL(document.URL);

// Get the URL that loaded us, if we're in an iframe
var parentUrl = document.referrer;
console.log('Parent URL:', parentUrl);

// Extract domain from referrer
if (parentUrl) {
    parentUrl = new URL(parentUrl);
    console.log('Parent hostname:', parentUrl.hostname);
    console.log('Parent pathname:', parentUrl.pathname);
}

/*
  Deal with setting siteName in one place. The order of precedence:
    siteConfig.js=>siteConfig.siteName (file storc8274cca-b3db-4a5f-88ff-c0e184bc681eed at project level)
    localStorage value 'siteName' (passed here as 'storSite')
    meta URL param ('siteName' passed file->file using file query param)
    http URL param ('siteName' passed document's http URL query param)

    Note that on the WordPress sites (VAL_WordPress_Explorers), sessionStorage is set in localSiteConfig.js from its own siteConfig.siteName or metaSite siteName.
    js/localSiteConfig.js is an optional include file, used to override others to force a siteName for a deployment.
*/
/*
  A site whose pages may name no siteName gets it from its domain, before the default of VAL. MVAL's species
  explorer template (VAL_WordPress_Explorers mval/page-species-explorer.php) doesn't load localSiteConfig.js,
  so a visitor landing on it directly in a new tab got VAL's checklist and Vermont's records (found 2026-12-10).
  Only the page's own host: document.referrer is also set by an ordinary link, so a VAL page reached from a
  link on MVAL's site would have become MVAL. MVAL's pages load these modules directly, not in an iframe.
*/
const siteHosts = [
  [/(^|\.)biodiversityworksmv\.org$/, 'mval'], //mval.biodiversityworksmv.org
  [/^mval(dev|stg)?\.wpengine\.com$/, 'mval'],  //WP Engine environments mval, mvaldev, mvalstg
];
function siteFromHost(httpUrl=thisUrl) {
  const hit = siteHosts.find(([pattern]) => pattern.test(httpUrl.hostname));
  if (hit) {console.log(`gbifDataConfig=>siteFromHost ${httpUrl.hostname} => siteName`, hit[1]);}
  return hit ? hit[1] : null;
}
export async function getSite(httpUrl=thisUrl) {
  //get URL search params from calling module file - a cool feature called a metaURL
  const metaUrl = new URL(import.meta.url); //lower case '.url' is a property
  const metaSite = metaUrl.searchParams.get('siteName'); //calling modules do this: import { dataConfig } from '../VAL_Web_Utilities/js/gbifDataConfig.js?siteName=val'
  console.log('gbifDataConfig=>getSite called by module with metaURL query param siteName', metaSite);
  const httpSite = httpUrl.searchParams.get('siteName')
  console.log('gbifDataConfig=>getSite called with http query param siteName', httpSite);
  const storSite = await getStoredData('siteName', '', '');
  console.log('gbifDataConfig=>getSite retrieved localStorage siteName', storSite);
  var siteName = httpSite ? httpSite : (metaSite ? metaSite : storSite); //http route param 'siteName' overrides file param 'siteName' overrides localStorage siteName
  siteName = siteName ? siteName : siteFromHost(httpUrl); //the domain of a site's own pages, eg. MVAL's
  siteName = siteName ? siteName : 'val'; //if none specified, default to VAL
  console.log('gbifDataConfig=>getSite RESULTANT siteName:', siteName);
  return siteName;
}
export var siteName = await getSite(thisUrl);

const gbifApi = "https://api.gbif.org/v1";
const hostUrl = thisUrl.host;
/*
  Where the VAL web apps are served from, and the names of their folders (and of other folders served beside them). Build every URL to a VAL file (data lists,
  region data, ...) from these, never from a hard-coded host or path, so the code works on every server:
  AWS (vtatlasoflife.org, staging), WP Engine pages (which load these modules from AWS), localhost and others.

  appServerUrl is the folder holding the app folders - the JS counterpart of get_val_server_name() in the
  WordPress theme. It is the URL this module was loaded from, up to the first app folder in its path, eg.
    https://vtatlasoflife.org/VAL_Data_Explorers/VAL_Web_Utilities/js/gbifDataConfig.js => https://vtatlasoflife.org/
  Each server must serve the app folders side by side under it, as vtatlasoflife.org does. A localhost dev server
  does that when run from the folder holding them (VAL_Data_Explorers/python_server.sh).
*/
const appPaths = {
  dataExplorers: 'VAL_Data_Explorers',
  speciesPage: 'VAL_Species_Page',
  webUtilities: 'VAL_Web_Utilities',
  leaflet: 'leaflet', //map layers, eg. geojson/Polygon_VT_Town_Boundaries.geojson
  speciesProfiles: 'species_profiles' //species distribution maps (distribution-png/)
};
const moduleUrl = new URL(import.meta.url);
const appRoot = moduleUrl.pathname.match(new RegExp(`^(.*?/)(?:${Object.values(appPaths).join('|')})/`));
const appServerUrl = `${moduleUrl.origin}${appRoot ? appRoot[1] : '/'}`;
const appUrls = Object.fromEntries(Object.entries(appPaths).map(([app, path]) => [app, `${appServerUrl}${path}/`]));
const listsUrl = `${appUrls.dataExplorers}data/`; //T&E and SGCN list CSVs (tneListPath, sgcnListPath)
console.log('gbifDataConfig=>appServerUrl', appServerUrl, appUrls);
const urlPath = thisUrl.pathname;
var urlRouts = urlPath.split('/'); //path contains route and file without host
console.log('gbifDataConfig=>urlRouts', urlRouts)
//WordPress use routes to pages, defined by the user. See eg. page-species-explorer-2022.php. etc.
var baseRoute = '/'; //Default. VAL WordPress has no baseRoute beyond host. Endpoints are routes mapped to pages within WordPress.
var homeEnd = '';
let wpRoute = { //WordPress routes to VAL data explorer endpoints
  dashboard:'',
  occurrences:'gbif-explorer',
  speciesList:'gbif-species-explorer',
  speciesProfile:'species-profile',
  literature:'gbif-literature',
  publishers:'gbif-publisher'
}
let htRoute = {
  dashboard:'_index.html',
  occurrences:'_occurrences.html',
  speciesList:'_species.html',
  speciesProfile:'_profile.html',
  literature:'_literature.html',
  publishers:'_publishers.html'
}
var exploreEnd = wpRoute.occurrences
var resultsEnd = wpRoute.speciesList
var profileEnd = wpRoute.speciesProfile
var literatEnd = wpRoute.literature
var publishEnd = wpRoute.publishers
if (hostUrl.includes('vtatlasoflife.org') || hostUrl.includes('localhost')) { //test sites use html for endpoints and has site-specific routing
  baseRoute = urlRouts.splice(0, urlRouts.length-1).join('/'); //remove the html file from the route and use what's left to build URLs for page links in code
  homeEnd = htRoute.dashboard;
  exploreEnd = htRoute.occurrences
  resultsEnd = htRoute.speciesList
  profileEnd = htRoute.speciesProfile
  literatEnd = htRoute.literature
  publishEnd = htRoute.publishers
}
baseRoute = baseRoute.replace('VAL_Species_Page', ''); //Sp Page includes this file to get paths. Remove it from baseRoute to allow link to find VAL_Data_Explorers
if (!baseRoute.endsWith('/')) {baseRoute += '/';}
const homeUrl = `${thisUrl.protocol}//${hostUrl}${baseRoute}${homeEnd}`;
const exploreUrl = `${thisUrl.protocol}//${hostUrl}${baseRoute}${exploreEnd}`;
const resultsUrl = `${thisUrl.protocol}//${hostUrl}${baseRoute}${resultsEnd}`;
const profileUrl = `${thisUrl.protocol}//${hostUrl}${baseRoute}${profileEnd}`;
const literatUrl = `${thisUrl.protocol}//${hostUrl}${baseRoute}${literatEnd}`;
const publishUrl = `${thisUrl.protocol}//${hostUrl}${baseRoute}${publishEnd}`;
console.log('gbifDataConfig=>hostUrl', hostUrl);
console.log('gbifDataConfig=>urlPath', urlPath);
console.log('gbifDataConfig=>baseRoute', baseRoute);
console.log('gbifDataConfig=>exploreUrl', exploreUrl);
console.log('gbifDataConfig=>resultsUrl', resultsUrl);
console.log('gbifDataConfig=>profileUrl', profileUrl);
console.log('gbifDataConfig=>literatUrl', literatUrl);
console.log('gbifDataConfig=>publishUrl', publishUrl);
//const allColumns = ['key','nubKey','canonicalName','scientificName','vernacularName','rank','taxonomicStatus','synonym','parentKey','parent','occurrences','images','childTaxa','iconImage'];
const columns = ['canonicalName','vernacularNames','rank','taxonomicStatus','childTaxa','parentTaxa','iconImage','occurrences']; //these are the columns that will be shown
const columNames = {
  'key':'Dataset Key',
  'nubKey':'Backbone Key',
  'parentKey':'Parent Key',
  'scientificName': 'Scientific Name',
  'canonicalName':'Taxon',
  'childTaxa': 'Child Taxa',
  'vernacularNames':'Common Names',
  'vernacularName':'Common Name',
  'rank':'Rank',
  'taxonomicStatus':'Status',
  'parent':'Parent Taxon',
  'parentTaxa': 'Parent Taxa',
  'higherClassificationMap':'Parent Taxa',
  'iconImage': 'Image',
  'occurrences':'Occurrences',
  'images':'Images',
  'family':'Family',
  'genus':'Genus',
  'species':'Species',
  'grank':'Global Rank',
  'srank':'State Rank',
  'slist':'State List',
  'flist':'Federal List',
  'sgcn':'SGCN',
  'iucn':'IUCN'
};
const drillRanks = ['GENUS','SPECIES','SUBSPECIES','VARIETY','FORM']; //ranks that always drill down for occurrence counts. Any rank also drills when GBIF has no match or no records for it - see getDrillSubTaxonKeys in gbifOccFacetCounts.js
const ranksPage = 'https://help.natureserve.org/biotics/content/record_management/Element_Files/Element_Tracking/ETRACK_Definitions_of_Heritage_Conservation_Status_Ranks.htm';
const helpDeskUrl = 'https://val.vtecostudies.org/help/';
/*
  Range by Region tab on the species profile (VAL_Species_Page/js/gbifBioRegions.js). A site's regionMap gives
  the URL of the module holding its regions - for each, the outline GBIF counts records in and the
  outline drawn on the map - and labels for the tab. A site without a regionMap has no Range by Region tab.
*/
const vtRegionMap = {
  data: `${appUrls.speciesPage}js/vtBioRegionsData.js`, //Vermont's nine ANR biophysical regions, built by scripts/build_vt_bioregions.py
  title: 'Vermont biophysical regions'
};
//The Martha's Vineyard Atlas's outline: its occurrence scope, and its one Range by Region region.
//scripts/build_mval_regions.py reads it from here, so rerun that script when this changes.
const mvalPolygon = 'POLYGON((-70.88803 41.35236,-70.82729 41.20741,-70.69115 41.31884,-70.4219 41.3302,-70.41887 41.41874,-70.59434 41.51395,-70.88803 41.35236))';
const mvalRegionMap = {
  data: `${appUrls.speciesPage}js/mvalRegionsData.js`, //Martha's Vineyard, built by scripts/build_mval_regions.py
  title: "Martha's Vineyard"
};
const config = {
  val: { //Vermont Atlas of Life
    atlasPlace: 'Vermont',
    atlasName: 'Vermont Atlas of Life',
    atlasAbbrev: 'VAL',
    atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
    helpDeskUrl: helpDeskUrl,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: 'https://hp-vtatlasoflife.gbif.org',
    inatProject: 'inaturalist-vermont',
    inatPlaceId: 47,
    gbifApi: gbifApi,
    gadmGid: 'USA.46_1', //'Vermont' GADM administrative bounding region
    regionMap: vtRegionMap, //Range by Region tab on the species profile
    speciesDatasetKey: '0b1735ff-6a66-454b-8686-cae1cbc732a2',
    speciesFilter: 'datasetKey=0b1735ff-6a66-454b-8686-cae1cbc732a2', //this replaces the above in speciesSearch so it can be something else
    publishingOrgKey: 'b6d09100-919d-4026-b35b-22be3dae7156', //VCE key
    occurrenceDatasetKey: '', //New idea from eButterfly config NOT implemented yet
    occurrenceFilter: 'gadm_gid=USA.46_1',
    columns: columns,
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: 'taxonSrank',
    natureServeSubnation: 'VT',
    // T&E and SGCN lists: see listsUrl above for where they are fetched from.
    tneListPath: `${listsUrl}tne_vt.csv`,
    sgcnListPath: `${listsUrl}sgcn_vt.csv`,
    mapSettings: {
      lat: 43.858297,
      lng: -72.446594,
      zoom: 7.75
    },
    rootRank: 'KINGDOM', //the starting view in the species explorer
    rootPredicate: {
      type: 'or',
      predicates: [
        // first include occurrences from the Country and Region that do not have coordinates
        {
          "type": "and",
          "predicates": [
            {
              "type": "equals",
              "key": "country",
              "value": "US"
            },
            {
              "type": "in",
              "key": "stateProvince", // state province is a free text field, but this is a good start I would think
              "values": [
                "Vermont",
                "vermont",
                "Vermont (state)"
              ]
            },
            {
              "type": "equals",
              "key": "hasCoordinate",
              "value": false
            },
            {
              "type": "equals",
              "key": "occurrenceStatus",
              "value": "PRESENT"
            }
          ]
        },
        // then include data having coordinates that has the correct GADM code
        {
            "type": "and",
            "predicates": [
            {
              "type": "equals",
              "key": "gadmGid",
              "value": "USA.46_1"
            },
            {
              "type": "equals",
              "key": "occurrenceStatus",
              "value": "PRESENT"
            }
          ]
        }
      ]
    }
  },

  /*
  Martha's Vineyard Occurrence Queries (used below and to generate species list):
  https://www.gbif.org/occurrence/map?has_geospatial_issue=false&geometry=POLYGON((-70.88803 41.35236,-70.82729 41.20741,-70.69115 41.31884,-70.4219 41.3302,-70.41887 41.41874,-70.59434 41.51395,-70.88803 41.35236))
  https://www.gbif.org/occurrence/search?country=US&locality=MARTHA%27S%20VINEYARD&advanced=1&has_coordinate=FALSE
  */
  mval: { //Martha's Vineyard Atlas of Life
    atlasPlace: 'Marthas Vineyard',
    atlasName: 'Marthas Vineyard Atlas of Life',
    atlasAbbrev: 'MVAL',
    atlasAdmin: 'MA', //the administrative governing region that sets regional species listing
    helpDeskUrl: false,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: false,
    inatProject: 'martha-s-vineyard-atlas-of-life',
    inatPlaceId: 142435,
    gbifApi: gbifApi,
    gadmGid: 'USA.22.4_1', //'Dukes County, MA' GADM administrative bounding region
    regionMap: mvalRegionMap, //Range by Region tab on the species profile
    speciesDatasetKey: '298a29ef-a66a-4330-93a1-ea59482e25d9', //Martha's Vineyard Regional Species List Dataset Key
    speciesFilter: 'datasetKey=298a29ef-a66a-4330-93a1-ea59482e25d9', //this replaces the above in speciesSearch
    publishingOrgKey: false, //MVAL is not a GBIF Publisher. Yet.
    occurrenceDatasetKey: '', //New idea from eButterfly config NOT implemented yet
    occurrenceFilter: `geometry=${mvalPolygon}`,
    columns: columns,
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: 'statusMVAL',
    natureServeSubnation: 'MA',
    //Massachusetts T&E (MESA list: E, T, SC) and SGCN, both from MassWildlife's 2025 State Wildlife Action Plan
    //SGCN list, built by VAL_Data_Explorers/scripts/build_ma_lists.py. See listsUrl above.
    //sgcnListColumn is the SGCN column the profile shows.
    tneListPath: `${listsUrl}tne_ma.csv`,
    sgcnListPath: `${listsUrl}sgcn_ma.csv`,
    sgcnListColumn: 'MA_SGCN',
    mapSettings: {
      lat: 41.4,
      lng: -70.6,
      zoom: 11
    },
    rootRank: 'KINGDOM', //the starting view in the species explorer
    rootPredicate: {
      type: 'or',
      predicates: [
        // first include occurrences from the Country and Region that do not have coordinates
        {
          "type": "and",
          "predicates": [
            {
              "type": "equals",
              "key": "country",
              "value": "US"
            },
            {
              "type": "in",
              "key": "locality",
              "values": [
                "Marthas Vineyard",
                "Martha's Vineyard"
              ]
            },
            {
              "type": "equals",
              "key": "hasCoordinate",
              "value": false
            }
          ]
        }
        ,{
          "type": "and",
          "predicates": [
            {
              "type": "within"
              //GBIF data-widgets use "key", "value"
              ,"key": "geometry"
              ,"value": mvalPolygon
              //GBIF v1 API uses just "geometry", but don't add it here - it crashes the gbif-data-widget. Handled in 
              //,"geometry": "POLYGON((-70.88803 41.35236,-70.82729 41.20741,-70.69115 41.31884,-70.4219 41.3302,-70.41887 41.41874,-70.59434 41.51395,-70.88803 41.35236))"
            }
          ]
        }
      ]
    }
  },
/*
  fieldMuseum: { //Chicago Field Museum
    atlasPlace: 'Field Museum',
    atlasName: 'Field Museum Atlas',
    atlasAbbrev: 'FMA',
    atlasAdmin: 'IL', //the administrative governing region that sets regional species listing
    helpDeskUrl: false,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: false,
    inatProject: false,
    inatPlaceId: false,
    gbifApi: gbifApi,
    gadmGid: '', // World GADM administrative bounding region?
    speciesDatasetKey: 'ad8da44f-646f-4244-a6d0-5d1085ec6984', //FMA Species Dataset Key has been removed
    speciesFilter: 'datasetKey=ad8da44f-646f-4244-a6d0-5d1085ec6984', //this replaces the above in speciesSearch
    publishingOrgKey: '7b8aff00-a9f8-11d8-944b-b8a03c50a862', //FMA publ key
    occurrenceDatasetKey: '', //New idea from eButterfly config NOT implemented yet
    occurrenceFilter: 'publishing_org=7b8aff00-a9f8-11d8-944b-b8a03c50a862',
    columns: columns,
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: false,
    mapSettings: {
      lat: 41.885,
      lng: -87.636,
      zoom: 2
    },
    rootRank: 'KINGDOM', //the starting view in the species explorer
    rootPredicate: {
      type: 'or',
      predicates: [
        // include data for publishing_org=7b8aff00-a9f8-11d8-944b-b8a03c50a862
        {
          "type": "equals",
          "key": "publishingOrg",
          "value": "7b8aff00-a9f8-11d8-944b-b8a03c50a862"
        }
      ]
    }
  },

  eButterfly: { //eButterfly datasets demo - constrained by eB dataset keys, species and occurrence, and no geographic bounding-box
    atlasPlace: 'eButterfly',
    atlasName: 'eButterfly Atlas',
    atlasAbbrev: 'eBA',
    atlasAdmin: false, //the administrative governing region that sets regional species listing
    helpDeskUrl: false,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: false,
    inatProject: false,
    inatPlaceId: false,
    gbifApi: gbifApi,
    gadmGid: false, //leave blank if N/A
    speciesDatasetKey: 'afff5f4d-742e-4db0-b750-6766306f3a0a', //Ebutterfly Species Dataset Key?
    //speciesFilter: 'datasetKey=afff5f4d-742e-4db0-b750-6766306f3a0a',
    speciesFilter: 'higherTaxonKey=6953&higherTaxonKey=5473&higherTaxonKey=7017&higherTaxonKey=9417&higherTaxonKey=5481&higherTaxonKey=1933999', //Filter to use if not speciesDatasetKey
    publishingOrgKey: false, //leave blank if N/A VCE is publisher of eButterfly datasets
    occurrenceDatasetKey: 'cf3bdc30-370c-48d3-8fff-b587a39d72d6', //New idea from eButterfly config NOT implemented yet
    occurrenceFilter: '', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
    columns: columns,
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: false,
    mapSettings: {
      lat: 41.885,
      lng: -87.636,
      zoom: 2
    },
    rootRank: 'FAMILY', //the starting view in the species explorer
    rootPredicate: {
      type: 'or',
      predicates: [
        // include data for 
        {
          "type": "equals",
          "key": "datasetKey",
          "value": "cf3bdc30-370c-48d3-8fff-b587a39d72d6"
        }
      ]
    }
  },
*/
  wwButterfly: { //eButterfly Worldwide demo - constrained by 6 butterfly families and no geographic bounding-box
    atlasPlace: 'eButterfly World',
    atlasName: 'eButterfly Atlas World Wide',
    atlasAbbrev: 'eBW',
    atlasAdmin: false, //the administrative governing region that sets regional species listing
    helpDeskUrl: false,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: false,
    inatProject: false,
    inatPlaceId: false,
    gbifApi: gbifApi,
    gadmGid: false, //leave blank if worldwide
    //speciesDatasetKey: 'f9d29a0f-b64f-40ee-8061-471a3c15a0fc', //Species Dataset Key
    //speciesFilter: 'datasetKey=f9d29a0f-b64f-40ee-8061-471a3c15a0fc',
    speciesDatasetKey: false,
    speciesFilter: 'taxonKey=6953&taxonKey=5473&taxonKey=7017&taxonKey=9417&taxonKey=5481&taxonKey=1933999', //Filter to use if not speciesDatasetKey
    publishingOrgKey: false, //leave blank if N/A
    occurrenceDatasetKey: '', //New idea NOT implemented yet
    occurrenceFilter: '', //'taxonKey=6953&taxonKey=5473&taxonKey=7017&taxonKey=9417&taxonKey=5481&taxonKey=1933999', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
    columns: columns,
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: false,
    mapSettings: {
      lat: 41.885,
      lng: -87.636,
      zoom: 2
    },
    rootRank: 'FAMILY', //the starting view in the species explorer
    rootPredicate: {
      type: 'or', //currently the only supported type
      predicates: [
        // include data for taxonKeys in superFamily Papilionoidea, which can't be used on its own,
        // so include all families:
        //  Hesperiidae: https://www.gbif.org/species/6953
        //  Lycaenidae: https://www.gbif.org/species/5473
        //  Nymphalidae: https://www.gbif.org/species/7017
        //  Papilionidae: https://www.gbif.org/species/9417
        //  Pieridae: https://www.gbif.org/species/5481
        //  Riodinidae: https://www.gbif.org/species/1933999
        //
        {"type":"equals", "key":"taxonKey", "value":"6953"},
        {"type":"equals", "key":"taxonKey", "value":"5473"},
        {"type":"equals", "key":"taxonKey", "value":"7017"},
        {"type":"equals", "key":"taxonKey", "value":"9417"},
        {"type":"equals", "key":"taxonKey", "value":"5481"},
        {"type":"equals", "key":"taxonKey", "value":"1933999"}
      //
      //  {
      //    "type": "in",
      //    "key": "taxonKey",
      //    "values": [
      //      "6953",
      //      "5473",
      //      "7017",
      //      "9417",
      //      "5481",
      //      "1933999"
      //    ]
      //  }
      //
      ]
    }
  },

  vtButterflies: { //VT Checklist of Butterflies
    atlasPlace: 'Vermont Butterfly',
    atlasName: 'VT Checklist of Butterflies',
    atlasAbbrev: 'VAL',
    atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
    helpDeskUrl: helpDeskUrl,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: false,
    inatProject: 'inaturalist-vermont',
    inatPlaceId: 47,
    gbifApi: gbifApi,
    gadmGid: 'USA.46_1', //leave blank if N/A
    regionMap: vtRegionMap, //Range by Region tab on the species profile
    speciesDatasetKey: '73eb16f0-4b06-4347-8069-459bc2d96ddb', //Species Dataset Key
    speciesFilter: 'datasetKey=73eb16f0-4b06-4347-8069-459bc2d96ddb', //Filter to use for species
    publishingOrgKey: false,
    occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
    columns: columns,
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: 'taxonSrank',
    natureServeSubnation: 'VT',
    tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
    sgcnListPath: `${listsUrl}sgcn_vt.csv`,
    mapSettings: {
      lat: 43.858297,
      lng: -72.446594,
      zoom: 7.75
    },
    rootRank: 'FAMILY', //the starting view in the species explorer
    rootPredicate: {
      type: 'or', //currently the only supported type
      predicates: [
        {
          "type": "and",
          "predicates": [
            {
              "type": "equals",
              "key": "gadmGid",
              "value": "USA.46_1"
            },
            {
              "type": "in",
              "key": "taxonKey",
              "values": [
                "6953",
                "5473",
                "7017",
                "9417",
                "5481"  //1933999-Riodinidae does not exist in Vermont
              ]
            }
          ]
        },
        {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "6953",
              "5473",
              "7017",
              "9417",
              "5481"  //1933999-Riodinidae does not exist in Vermont
            ]
          }
        ]
      }
    ]
    }
  },
  vtMammals: { //Checklist of Vermont Mammals
    atlasPlace: 'Vermont Mammal',
    atlasName: 'VT Checklist of Mammals',
    atlasAbbrev: 'VAL',
    atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
    helpDeskUrl: helpDeskUrl,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: false,
    inatProject: 'inaturalist-vermont',
    inatPlaceId: 47,
    gbifApi: gbifApi,
    gadmGid: 'USA.46_1', //leave blank if N/A
    regionMap: vtRegionMap, //Range by Region tab on the species profile
    speciesDatasetKey: 'f2faaa4c-74e9-457a-8265-06ef5cc73626', //Species Dataset Key
    speciesFilter: 'datasetKey=f2faaa4c-74e9-457a-8265-06ef5cc73626', //Filter to use for species
    publishingOrgKey: false,
    occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
    columns: columns,
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: 'taxonSrank',
    natureServeSubnation: 'VT',
    tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
    sgcnListPath: `${listsUrl}sgcn_vt.csv`,
    mapSettings: {
      lat: 43.858297,
      lng: -72.446594,
      zoom: 7.75
    },
    rootRank: 'ORDER', //the starting view in the species explorer
    rootPredicate: {
      type: 'or', //currently the only supported type
      predicates: [
        {
          "type": "and",
          "predicates": [
            {
              "type": "equals",
              "key": "gadmGid",
              "value": "USA.46_1"
            },
            {
              "type": "in",
              "key": "taxonKey",
              "values": [
                "359",
              ]
            }
          ]
        },
        {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "359",
            ]
          }
        ]
      }
    ]
    }
  },
  //https://www.gbif.org/occurrence/search?country=US&has_coordinate=false&taxon_key=17&taxon_key=18&taxon_key=34&taxon_key=73&taxon_key=94&taxon_key=95&taxon_key=96&taxon_key=7501587&state_province=vermont&advanced=1
  //https://www.gbif.org/occurrence/search?gadm_gid=USA.46_1&taxon_key=17&taxon_key=18&taxon_key=34&taxon_key=73&taxon_key=94&taxon_key=95&taxon_key=96&taxon_key=7501587
  //Neocallimastigomycota Glomeromycota Basidiomycota Blastocladiomycota Chytridiomycota Ascomycota Zygomycota Microsporidia 
  vtFungi: { //Checklist of Vermont Macro Fungi
    atlasPlace: 'Vermont Fungi',
    atlasName: 'VT Fungi',
    atlasAbbrev: 'VAL',
    atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
    helpDeskUrl: helpDeskUrl,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: false,
    inatProject: 'inaturalist-vermont',
    inatPlaceId: 47,
    gbifApi: gbifApi,
    gadmGid: 'USA.46_1', //leave blank if N/A
    regionMap: vtRegionMap, //Range by Region tab on the species profile
    speciesDatasetKey: '440956b7-3d27-4b6c-89a0-426aa9524ef3', //Species Dataset Key
    speciesFilter: 'datasetKey=440956b7-3d27-4b6c-89a0-426aa9524ef3', //'higherTaxonKey=160776583&higherTaxonKey=160780279',
    publishingOrgKey: false,
    literatureFilters: ['Neocallimastigomycota', 'Glomeromycota', 'Basidiomycota', 'Blastocladiomycota', 'Chytridiomycota', 'Ascomycota', 'Zygomycota', 'Microsporidia'],
    occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
    columns: columns,
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: 'taxonSrank',
    natureServeSubnation: 'VT',
    tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
    sgcnListPath: `${listsUrl}sgcn_vt.csv`,
    mapSettings: {
      lat: 43.858297,
      lng: -72.446594,
      zoom: 7.75
    },
    rootRank: 'PHYLUM', //the starting view in the species explorer
    rootPredicate: {
      type: 'or', //currently the only supported type
      predicates: [
        {
          "type": "and",
          "predicates": [
            {
              "type": "equals",
              "key": "gadmGid",
              "value": "USA.46_1"
            },
            {
              "type": "in",
              "key": "taxonKey",
              "values": [
                "17",
                "18",
                "34",
                "73",
                "94",
                "95",
                "96",
                "7501587"
              ]
            }
          ]
        },
        {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "17",
              "18",
              "34",
              "73",
              "94",
              "95",
              "96",
              "7501587"
            ]
          }
        ]
      }
    ]
    }
  },
  //VT Bees: 950853df-adf7-4c5a-b955-266bb6a194df
  vtBees: { //Checklist of Vermont Bees
    atlasPlace: 'Vermont Bees',
    atlasName: 'VT Bees',
    atlasAbbrev: 'VAL',
    atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
    helpDeskUrl: helpDeskUrl,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: false,
    inatProject: 'vermont-wild-bee-survey',
    inatPlaceId: 47, //this used to query iNat observers
    gbifApi: gbifApi,
    gadmGid: 'USA.46_1', //leave blank if N/A
    regionMap: vtRegionMap, //Range by Region tab on the species profile
    speciesDatasetKey: '950853df-adf7-4c5a-b955-266bb6a194df',
    speciesFilter: 'datasetKey=950853df-adf7-4c5a-b955-266bb6a194df',
    publishingOrgKey: false,
    literatureFilters: ['Apoidea','Anthophila','Andrenidae','Apidae','Colletidae','Halictidae','Megachilidae','Melittidae'],
    occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
    columns: columns, 
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: 'taxonSrank',
    natureServeSubnation: 'VT',
    tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
    sgcnListPath: `${listsUrl}sgcn_vt.csv`,
    mapSettings: {
      lat: 43.858297,
      lng: -72.446594,
      zoom: 7.75
    },
    rootRank: 'FAMILY', //the starting view in the species explorer
    rootPredicate: {
      type: 'or', //currently the only supported type
      predicates: [
        {
          "type": "and",
          "predicates": [
            {
              "type": "equals",
              "key": "gadmGid",
              "value": "USA.46_1"
            },
            {
              "type": "in",
              "key": "taxonKey",
              "values": [
                "7901", //Andrenidae
                "4334", //Apidae
                "7905", //Colletidae
                "7908", //Halictidae
                "7911", //Megachilidae
                "4345" //Melittidae
              ]
            }
          ]
        },
        {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "7901", //Andrenidae
              "4334", //Apidae
              "7905", //Colletidae
              "7908", //Halictidae
              "7911", //Megachilidae
              "4345" //Melittidae
            ]
        }
        ]
      }
    ]
    }
  },
  //https://www.gbif.org/occurrence/download?gadm_gid=USA&taxon_key=7901&taxon_key=4334&taxon_key=7905&taxon_key=7908&taxon_key=7911&taxon_key=4345&taxon_key=7916&occurrence_status=present
  //https://www.gbif.org/occurrence/download?country=US&has_coordinate=false&taxon_key=7901&taxon_key=4334&taxon_key=7905&taxon_key=7908&taxon_key=7911&taxon_key=4345&taxon_key=7916&occurrence_status=present
  usBees: { //Checklist of United States Bees
    atlasPlace: 'United States Bees',
    atlasName: 'US Bees',
    atlasAbbrev: 'USB',
    atlasAdmin: 'US', //the administrative governing region that sets regional species listing
    helpDeskUrl: false,
    thisUrl: thisUrl,
    hostUrl: hostUrl,
    homeUrl: homeUrl,
    exploreUrl: exploreUrl,
    resultsUrl: resultsUrl,
    profileUrl: profileUrl,
    literatUrl: literatUrl,
    publishUrl: publishUrl,
    gbifPortal: false,
    inatProject: false,
    inatPlaceId: 47, //this used to query iNat observers
    gbifApi: gbifApi,
    gadmGid: 'USA', //leave blank if N/A
    speciesDatasetKey: 'a5abc760-57e0-42ce-a6f3-c28960a7167b', //can be left blank if speciesFilter is valid
    speciesFilter: 'datasetKey=a5abc760-57e0-42ce-a6f3-c28960a7167b', //'higherTaxonKey=220770051', //Hymenoptera
    publishingOrgKey: false,
    literatureFilters: ['Andrenidae','Apidae','Colletidae','Halictidae','Megachilidae','Melittidae','Stenotritidae'],
    occurrenceFilter: 'gadm_gid=USA', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
    columns: columns,
    columNames: columNames,
    drillRanks: drillRanks,
    downloadOccurrenceCounts: 1,
    conservationStatusName: 'IUCN',
    mapSettings: {
      lat: 40.75,
      lng: -100.0,
      zoom: 3.75
    },
    rootRank: 'FAMILY', //the starting view in the species explorer
    rootPredicate: {
      type: 'or', //currently the only supported type
      predicates: [
        {
          "type": "and",
          "predicates": [
            {
              "type": "equals",
              "key": "gadmGid",
              "value": "USA"
            },
            {
              "type": "in",
              "key": "taxonKey",
              "values": [
                "7901", //Andrenidae
                "4334", //Apidae
                "7905", //Colletidae
                "7908", //Halictidae
                "7911", //Megachilidae
                "4345", //Melittidae
                "7916"  //Stenotritidae
              ]
            }
          ]
        },
        {
          "type": "and",
          "predicates": [
            {
              "type": "equals",
              "key": "country",
              "value": "US"
            },
            {
              "type": "equals",
              "key": "hasCoordinate",
              "value": false
            },
            {
              "type": "in",
              "key": "taxonKey",
              "values": [
                "7901", //Andrenidae
                "4334", //Apidae
                "7905", //Colletidae
                "7908", //Halictidae
                "7911", //Megachilidae
                "4345", //Melittidae
                "7916"  //Stenotritidae
              ]
            }
          ]
        }
      ]
    }
  },
//VT LadyBeetles: 97297349-0864-4e3a-b6e1-1a80a0594e00
vtLadyBeetles: { //Checklist of Vermont Lady Beetles
  atlasPlace: 'Vermont Lady Beetles',
  atlasName: 'VT Lady Beetles',
  atlasAbbrev: 'VAL',
  atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
  helpDeskUrl: helpDeskUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: 'inaturalist-vermont',
  inatPlaceId: 47, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA.46_1', //leave blank if N/A
  regionMap: vtRegionMap, //Range by Region tab on the species profile
  speciesDatasetKey: '97297349-0864-4e3a-b6e1-1a80a0594e00',
  speciesFilter: 'datasetKey=97297349-0864-4e3a-b6e1-1a80a0594e00',
  publishingOrgKey: false,
  literatureFilters: [],
  occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns,
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  natureServeSubnation: 'VT',
  tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
  sgcnListPath: `${listsUrl}sgcn_vt.csv`,
  mapSettings: {
    lat: 43.858297,
    lng: -72.446594,
    zoom: 7.75
  },
  rootRank: 'GENUS', //the starting view in the species explorer
  rootPredicate: {
    type: 'or', //currently the only supported type
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "gadmGid",
            "value": "USA.46_1"
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "7782" //Coccinelidae
            ]
          }
        ]
      },
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "7782" //Coccinelidae
            ]
          }
        ]
      }
    ]
  }
},
vtPlants: {
  atlasPlace: 'Vermont Plants',
  atlasName: 'VT Plants',
  atlasAbbrev: 'VAL',
  atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
  helpDeskUrl: helpDeskUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: 'inaturalist-vermont',
  inatPlaceId: 47, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA.46_1', //leave blank if N/A
  regionMap: vtRegionMap, //Range by Region tab on the species profile
  speciesDatasetKey: 'cdfc1cef-177b-45a0-8ba6-c686cadae556',
  speciesFilter: 'datasetKey=cdfc1cef-177b-45a0-8ba6-c686cadae556',
  publishingOrgKey: false,
  literatureFilters: [],
  occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns,
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  natureServeSubnation: 'VT',
  tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
  sgcnListPath: `${listsUrl}sgcn_vt.csv`,
  mapSettings: {
    lat: 43.858297,
    lng: -72.446594,
    zoom: 7.75
  },
  rootRank: 'PHYLUM', //the starting view in the species explorer
  rootPredicate: {
    type: 'or',
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "gadmGid",
            "value": "USA.46_1"
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              6
            ]
          }
        ]
      },
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince",
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              6
            ]
          }
        ]
      }
    ]
  }
},
vtOrthoptera: { //Checklist of Vermont Orthoptera
  atlasPlace: 'Vermont Orthoptera',
  atlasName: 'VT Orthoptera',
  atlasAbbrev: 'VAL', //very short abbreviation for eg. stats above phenology charts
  atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
  helpDeskUrl: helpDeskUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: 'inaturalist-vermont',
  inatPlaceId: 47, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA.46_1', //leave blank if N/A
  regionMap: vtRegionMap, //Range by Region tab on the species profile
  speciesDatasetKey: '92d38ab4-155e-4efc-977f-f5a64af82c32',
  speciesFilter: 'datasetKey=92d38ab4-155e-4efc-977f-f5a64af82c32',
  publishingOrgKey: false,
  literatureFilters: [],
  occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns,
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  natureServeSubnation: 'VT',
  tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
  sgcnListPath: `${listsUrl}sgcn_vt.csv`,
  mapSettings: {
    lat: 43.858297,
    lng: -72.446594,
    zoom: 7.75
  },
  rootRank: 'FAMILY', //the starting view in the species explorer
  rootPredicate: { //constrains views of occurrences in GBIF data widget
    type: 'or', //currently the only supported type
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "gadmGid",
            "value": "USA.46_1"
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "1458" //Orthoptera
            ]
          }
        ]
      },
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "1458" //Orthoptera
            ]
          }
        ]
      }
    ]
  }
},
vtOdonata: { //Checklist of Vermont Odonata
  atlasPlace: 'Vermont Odonata',
  atlasName: 'VT Odonata',
  atlasAbbrev: 'VAL', //very short abbreviation for eg. stats above phenology charts
  atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
  helpDeskUrl: helpDeskUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: 'inaturalist-vermont',
  inatPlaceId: 47, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA.46_1', //leave blank if N/A
  regionMap: vtRegionMap, //Range by Region tab on the species profile
  speciesDatasetKey: '14830966-e6d4-4026-ba28-572ece9c0f76',
  speciesFilter: 'datasetKey=14830966-e6d4-4026-ba28-572ece9c0f76',
  publishingOrgKey: false,
  literatureFilters: [],
  occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns,
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  natureServeSubnation: 'VT',
  tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
  sgcnListPath: `${listsUrl}sgcn_vt.csv`,
  mapSettings: {
    lat: 43.858297,
    lng: -72.446594,
    zoom: 7.75
  },
  rootRank: 'FAMILY', //the starting view in the species explorer
  rootPredicate: { //constrains views of occurrences in GBIF data widget
    type: 'or', //currently the only supported type
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "gadmGid",
            "value": "USA.46_1"
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "789" //Odonata
            ]
          }
        ]
      },
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "789" //Odonata
            ]
          }
        ]
      }
    ]
  }
},
vtBryophytes: { //Checklist of Vermont Bryophytes
  atlasPlace: 'Vermont Broyophytes',
  atlasName: 'VT Broyophytes',
  atlasAbbrev: 'VAL', //very short abbreviation for eg. stats above phenology charts
  atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
  helpDeskUrl: helpDeskUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: 'inaturalist-vermont',
  inatPlaceId: 47, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA.46_1', //leave blank if N/A
  regionMap: vtRegionMap, //Range by Region tab on the species profile
  speciesDatasetKey: '7e5e48cb-3593-4dc8-9d51-1ff0910ec35b',
  speciesFilter: 'datasetKey=7e5e48cb-3593-4dc8-9d51-1ff0910ec35b',
  publishingOrgKey: false,
  literatureFilters: [],
  occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns,
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  natureServeSubnation: 'VT',
  tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
  sgcnListPath: `${listsUrl}sgcn_vt.csv`,
  mapSettings: {
    lat: 43.858297,
    lng: -72.446594,
    zoom: 7.75
  },
  rootRank: 'PHYLUM', //the starting view in the species explorer
  rootPredicate: { //constrains views of occurrences in GBIF data widget
    type: 'or', //currently the only supported type
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "gadmGid",
            "value": "USA.46_1"
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "35", //Phylum~Bryophyta~Mosses
              "13", //Phylum~Anthocerotophyta~Hornworts
              "9"   //Phylum~Marchantiophyta~Liverworts
            ]
          }
        ]
      },
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "35", //Phylum~Bryophyta~Mosses
              "13", //Phylum~Anthocerotophyta~Hornworts
              "9"   //Phylum~Marchantiophyta~Liverworts
            ]
          }
        ]
      }
    ]
  }
},
vtVascularPlants: { //Checklist of Vermont Vascular Plants
  atlasPlace: 'Vermont Vascular Plants',
  atlasName: 'VT Vascular Plants',
  atlasAbbrev: 'VVP', //very short abbreviation for eg. stats above phenology charts
  atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
  helpDeskUrl: helpDeskUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: 'inaturalist-vermont',
  inatPlaceId: 47, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA.46_1', //leave blank if N/A
  regionMap: vtRegionMap, //Range by Region tab on the species profile
  speciesDatasetKey: 'aec49038-a557-4ba3-9142-6670c5fd2af3',
  speciesFilter: 'datasetKey=aec49038-a557-4ba3-9142-6670c5fd2af3',
  publishingOrgKey: false,
  literatureFilters: [],
  occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns,
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  natureServeSubnation: 'VT',
  tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
  sgcnListPath: `${listsUrl}sgcn_vt.csv`,
  mapSettings: {
    lat: 43.858297,
    lng: -72.446594,
    zoom: 7.75
  },
  rootRank: 'CLASS', //the starting view in the species explorer
  rootPredicate: { //constrains views of occurrences in GBIF data widget
    type: 'or', //currently the only supported type
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "gadmGid",
            "value": "USA.46_1"
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "7707728" //Phylum~tracheophytes
            ]
          }
        ]
      },
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "7707728" //Phylum~tracheophytes
            ]
          }
        ]
      }
    ]
  }
},
vtBirds: { //Checklist of Vermont Birds
  atlasPlace: 'Vermont Birds',
  atlasName: 'VT Birds',
  atlasAbbrev: 'VB', //very short abbreviation for eg. stats above phenology charts
  atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
  helpDeskUrl: helpDeskUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: 'inaturalist-vermont',
  inatPlaceId: 47, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA.46_1', //leave blank if N/A
  regionMap: vtRegionMap, //Range by Region tab on the species profile
  speciesDatasetKey: 'c8274cca-b3db-4a5f-88ff-c0e184bc681e',
  speciesFilter: 'datasetKey=c8274cca-b3db-4a5f-88ff-c0e184bc681e',
  publishingOrgKey: false,
  literatureFilters: [],
  occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns,
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  natureServeSubnation: 'VT',
  tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
  sgcnListPath: `${listsUrl}sgcn_vt.csv`,
  mapSettings: {
    lat: 43.858297,
    lng: -72.446594,
    zoom: 7.75
  },
  rootRank: 'CLASS', //the starting view in the species explorer
  rootPredicate: { //constrains views of occurrences in GBIF data widget
    type: 'or', //currently the only supported type
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "gadmGid",
            "value": "USA.46_1"
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "212" //Class~Aves
            ]
          }
        ]
      },
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "212" //Class~Aves
            ]
          }
        ]
      }
    ]
  }
},
vtFishes: { //Checklist of Vermont Fishes
  atlasPlace: 'Vermont Fishes',
  atlasName: 'VT Fishes',
  atlasAbbrev: 'VF', //very short abbreviation for eg. stats above phenology charts
  atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
  helpDeskUrl: helpDeskUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: 'inaturalist-vermont',
  inatPlaceId: 47, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA.46_1', //leave blank if N/A
  regionMap: vtRegionMap, //Range by Region tab on the species profile
  speciesDatasetKey: 'a26b4ca8-8d38-4acc-b0a6-ff5c39d6acc2',
  speciesFilter: 'datasetKey=a26b4ca8-8d38-4acc-b0a6-ff5c39d6acc2',
  publishingOrgKey: false,
  literatureFilters: [],
  occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns,
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  natureServeSubnation: 'VT',
  tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
  sgcnListPath: `${listsUrl}sgcn_vt.csv`,
  mapSettings: {
    lat: 43.858297,
    lng: -72.446594,
    zoom: 7.75
  },
  rootRank: 'CLASS', //the starting view in the species explorer. Checklist classes are Actinopterygii and Petromyzonti.
  rootPredicate: { //constrains views of occurrences in GBIF data widget
    //GBIF backbone has no class Actinopterygii - its orders sit directly under Chordata - so ray-finned fishes are listed by order.
    type: 'or', //currently the only supported type
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "gadmGid",
            "value": "USA.46_1"
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "494", //Amiiformes
              "1167", //Lepisosteiformes
              "1103", //Acipenseriformes
              "549", //Gadiformes
              "548", //Esociformes
              "587", //Perciformes
              "1310", //Percopsiformes
              "547", //Cyprinodontiformes
              "495", //Anguilliformes
              "538", //Clupeiformes
              "1069", //Osteoglossiformes
              "1313", //Salmoniformes
              "708", //Siluriformes
              "550", //Gasterosteiformes
              "1068", //Osmeriformes
              "496", //Atheriniformes
              "1153", //Cypriniformes
              "590", //Scorpaeniformes
              "11881065" //Class~Petromyzonti (lampreys)
            ]
          }
        ]
      },
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "494", //Amiiformes
              "1167", //Lepisosteiformes
              "1103", //Acipenseriformes
              "549", //Gadiformes
              "548", //Esociformes
              "587", //Perciformes
              "1310", //Percopsiformes
              "547", //Cyprinodontiformes
              "495", //Anguilliformes
              "538", //Clupeiformes
              "1069", //Osteoglossiformes
              "1313", //Salmoniformes
              "708", //Siluriformes
              "550", //Gasterosteiformes
              "1068", //Osmeriformes
              "496", //Atheriniformes
              "1153", //Cypriniformes
              "590", //Scorpaeniformes
              "11881065" //Class~Petromyzonti (lampreys)
            ]
          }
        ]
      }
    ]
  }
},
vtHerps: { //Checklist of Vermont Reptiles and Amphibians
  atlasPlace: 'Vermont Reptiles and Amphibians',
  atlasName: 'VT Herps',
  atlasAbbrev: 'VH', //very short abbreviation for eg. stats above phenology charts
  atlasAdmin: 'VT', //the administrative governing region that sets regional species listing
  helpDeskUrl: helpDeskUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: 'inaturalist-vermont',
  inatPlaceId: 47, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA.46_1', //leave blank if N/A
  regionMap: vtRegionMap, //Range by Region tab on the species profile
  speciesDatasetKey: 'e93bfa77-2120-454e-b9ec-2d329b94e4c3',
  speciesFilter: 'datasetKey=e93bfa77-2120-454e-b9ec-2d329b94e4c3',
  publishingOrgKey: false,
  literatureFilters: [],
  occurrenceFilter: 'gadm_gid=USA.46_1', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns,
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  natureServeSubnation: 'VT',
  tneListPath: `${listsUrl}tne_vt.csv`, //see listsUrl
  sgcnListPath: `${listsUrl}sgcn_vt.csv`,
  mapSettings: {
    lat: 43.858297,
    lng: -72.446594,
    zoom: 7.75
  },
  rootRank: 'CLASS', //the starting view in the species explorer. Checklist classes are Amphibia and Reptilia.
  rootPredicate: { //constrains views of occurrences in GBIF data widget
    //GBIF backbone has no class Reptilia (only empty synonym stubs) - Testudines and Squamata are classes under Chordata - so reptiles are listed by those.
    type: 'or', //currently the only supported type
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "gadmGid",
            "value": "USA.46_1"
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "131", //Class~Amphibia
              "11418114", //Class~Testudines (GBIF backbone has no class Reptilia)
              "11592253" //Class~Squamata
            ]
          }
        ]
      },
      {
        "type": "and",
        "predicates": [
          {
            "type": "equals",
            "key": "country",
            "value": "US"
          },
          {
            "type": "in",
            "key": "stateProvince", // state province is a free text field, but this is a good start I would think
            "values": [
              "Vermont",
              "vermont",
              "Vermont (state)"
            ]
          },
          {
            "type": "equals",
            "key": "hasCoordinate",
            "value": false
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "131", //Class~Amphibia
              "11418114", //Class~Testudines (GBIF backbone has no class Reptilia)
              "11592253" //Class~Squamata
            ]
          }
        ]
      }
    ]
  }
},
cSWGBees: { //Checklist of cSWG SGCN Bees
  atlasPlace: 'cSWG SGCN Bees',
  atlasName: 'cSWG Bees',
  atlasAbbrev: 'cSWG',
  atlasAdmin: ['CA','WA','TX','VT'], //the administrative governing region(s) that set regional species listing
  helpDeskUrl: false,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  gbifPortal: false,
  inatProject: false,
  inatPlaceId: false, //this used to query iNat observers
  gbifApi: gbifApi,
  gadmGid: 'USA', //leave blank if N/A
  speciesDatasetKey: '596684d0-83c7-4935-b8b8-97f21b3645bf',
  speciesFilter: 'datasetKey=596684d0-83c7-4935-b8b8-97f21b3645bf',
  publishingOrgKey: false,
  literatureFilters: ['Apoidea','Anthophila','Andrenidae','Apidae','Colletidae','Halictidae','Megachilidae','Melittidae'],
  occurrenceFilter: 'gadm_gid=USA', //leave blank if scope is world - this is used in speciesExplorer for each taxonKey - it can be geographic limit or a publishingOrg
  columns: columns, 
  columNames: columNames,
  drillRanks: drillRanks,
  downloadOccurrenceCounts: 1,
  conservationStatusName: 'taxonSrank',
  mapSettings: {
    lat: 39.8283,
    lng: -98.5795,
    zoom: 4.5
  },
  rootRank: 'FAMILY', //the starting view in the species explorer
  rootPredicate: {
    type: 'or', //currently the only supported type
    predicates: [
      {
        "type": "and",
        "predicates": [
          {
            "type": "in",
            "key": "gadmGid",
            "values": [
              "USA.46_1", //Vermont
              "USA.44_1", //Texas
              "USA.48_1", //Washington
              "USA.5_1"   //California            
              ]
          },
          {
            "type": "in",
            "key": "taxonKey",
            "values": [
              "7901", //Andrenidae
              "4334", //Apidae
              "7905", //Colletidae
              "7908", //Halictidae
              "7911", //Megachilidae
              "4345" //Melittidae
            ]
          }
        ]
      },
      {
      "type": "and",
      "predicates": [
        {
          "type": "equals",
          "key": "country",
          "value": "US"
        },
        {
          "type": "in",
          "key": "stateProvince", // state province is a free text field, but this is a good start I would think
          "values": [
            "Vermont",
            "vermont",
            "Vermont (state)"
          ]
        },
        {
          "type": "equals",
          "key": "hasCoordinate",
          "value": false
        },
        {
          "type": "in",
          "key": "taxonKey",
          "values": [
            "7901", //Andrenidae
            "4334", //Apidae
            "7905", //Colletidae
            "7908", //Halictidae
            "7911", //Megachilidae
            "4345" //Melittidae
          ]
      }
      ]
    }
  ]
  }
}

} //end of config

/*
  Sub-atlases: an atlas that shows only some of a parent atlas's taxa, eg. VT Bumble Bees from VT Bees.
  The parent's species list (its GBIF checklist) stays the only list to maintain - the sub-atlas is the
  parent's config with its taxonomic scope narrowed in the two places atlases are scoped by taxon:

    taxonKeys - the scoping taxa's GBIF BACKBONE keys - the only definition of a sub-atlas's scope. They:
                - replace the taxonKey predicates in rootPredicate, which scopes every occurrence query
                  (dashboard counts, data widget, maps, charts). A rootPredicate branch with no taxonKey gets one.
                - scope every species search (dashboard counts, species list, explorer, autocomplete). Those
                  search the parent's checklist, whose higherTaxonKey takes only the checklist's own keys (a
                  backbone key finds nothing), so resolveListKeys finds the checklist usage whose nubKey is
                  each backbone key when the page loads, and adds it to speciesFilter as higherTaxonKey. GBIF
                  ORs repeated higherTaxonKeys, so several are a union.
                Never write a checklist's own keys here: GBIF gives every usage a new key each time the
                checklist is republished, so a hard-coded one silently matches nothing after the next one
                (VT Bumble Bees showed 0 species after the 2026-12-10 republish of VT Bees).

  Everything else - geography, lists, columns, map settings - comes from the parent, so it stays in
  step with it. Pass overrides for what must differ: at least atlasPlace, atlasName and atlasAbbrev
  (atlasAbbrev names the species list's occurrence-count column).
  Add the sub-atlas's name to siteNames in VAL_Data_Explorers/js/gbifSiteConfig.js.
*/
function subAtlas(parent, {taxonKeys}, overrides={}) {
  const taxa = {type: 'in', key: 'taxonKey', values: taxonKeys.map(String)};
  const scope = pred => {
    if ('or' == pred.type.toLowerCase()) {return {...pred, predicates: pred.predicates.map(scope)};}
    if ('and' == pred.type.toLowerCase()) {return {...pred, predicates: [...pred.predicates.filter(p => 'taxonKey' != p.key), taxa]};}
    if ('taxonKey' == pred.key) {return taxa;}
    return {type: 'and', predicates: [pred, taxa]};
  };
  return {
    ...parent,
    scopeTaxonKeys: taxonKeys, //speciesFilter gets their checklist keys in resolveListKeys
    rootPredicate: scope(parent.rootPredicate),
    ...overrides
  };
}

config.vtBumbleBees = subAtlas(config.vtBees, {
    taxonKeys: [1340278] //Bombus in the GBIF backbone
  }, {
    atlasPlace: 'Vermont Bumble Bees',
    atlasName: 'VT Bumble Bees',
    atlasAbbrev: 'VBB',
    literatureFilters: ['Bombus'],
    rootRank: 'SPECIES' //the starting view in the species explorer. 'SUBGENUS' would start at Bombus's 8 subgenera.
  }
);

/*
  Add a sub-atlas's scope to its speciesFilter as the parent checklist's own keys for its backbone taxonKeys:
  the backbone taxon's name, then a search of the checklist for it, keeping the usage whose nubKey is that
  backbone key. Two requests per taxon, on each page load, for the chosen atlas only; not cached, so a
  republished checklist is picked up at once. A taxon that can't be resolved (no usage with that nubKey, or
  GBIF unreachable) gets a key GBIF rejects, so species counts show as unavailable instead of as 0 or as
  the whole parent list.
  COL: the v1 species API rejects COL keys and checklist usages have no COL counterpart of nubKey, so under
  the Catalogue of Life this lookup has to match usages to COL another way (v2 match, or the list's taxonID).
*/
async function resolveListKeys(cfg) {
  const keys = await Promise.all(cfg.scopeTaxonKeys.map(async bone => {
    try {
      const taxon = await gbifFetchJson(`${gbifApi}/species/${bone}`);
      const url = `${gbifApi}/species/search?${cfg.speciesFilter}&q=${encodeURIComponent(taxon.canonicalName)}&rank=${taxon.rank}&limit=100`;
      const hits = ((await gbifFetchJson(url)).results || []).filter(u => u.nubKey == bone);
      const hit = hits.find(u => 'ACCEPTED' == u.taxonomicStatus) || hits[0]; //a synonym can share the nubKey
      if (hit) {return hit.key;}
      console.error(`gbifDataConfig=>resolveListKeys: no usage with nubKey ${bone} (${taxon.rank} ${taxon.canonicalName}) in`, url);
    } catch (err) {
      console.error(`gbifDataConfig=>resolveListKeys: could not look up backbone key ${bone}`, err);
    }
    return `unresolved-${bone}`;
  }));
  cfg.speciesFilter = [cfg.speciesFilter, ...keys.map(key => `higherTaxonKey=${key}`)].join('&');
  console.log('gbifDataConfig=>resolveListKeys speciesFilter:', cfg.speciesFilter);
}

export let dataConfig = config[siteName];
if (dataConfig && dataConfig.scopeTaxonKeys) {await resolveListKeys(dataConfig);}
if (dataConfig) {dataConfig.ranksPage = ranksPage;} //help reference page for conservation ranks
export let hostConfig = {
  appServerUrl: appServerUrl,
  appPaths: appPaths,
  appUrls: appUrls,
  parentUrl: parentUrl,
  thisUrl: thisUrl,
  hostUrl: hostUrl,
  homeUrl: homeUrl,
  exploreUrl: exploreUrl,
  resultsUrl: resultsUrl,
  profileUrl: profileUrl,
  literatUrl: literatUrl,
  publishUrl: publishUrl,
  baseRoute: baseRoute,
  wpRoute: wpRoute,
  htRoute: htRoute
}
//configuration overrides for embedded species-list
export let mbedConfig = {
  columns: ['family', 'canonicalName','vernacularName','grank','srank','sgcn','slist','flist'],
  rootRank: ['SPECIES'],
  taxonomicStatus: ['ACCEPTED'],
  limit: 500,
  columNames: {
    canonicalName: 'Scientific Name'
  }
}

/*
  Parse rootPredicate into an array of http query parameters for combined and iterative calls to API here
  The 'xClud' flag means 'exclude taxon filters'
  NOTE: AND and IN queries are appended to lists of &-delimited contiguous queries instead of separate array-elements
  NOTE: Queries are NOT prefixed by ?
*/
export function predicateToQueries(rootPredicate=dataConfig.rootPredicate, xClud=false) {
  let qrys = [];
  if ('or' == rootPredicate.type.toLowerCase()) {
    for (var topIdx=0; topIdx<rootPredicate.predicates.length;topIdx++) {
      let topEle = rootPredicate.predicates[topIdx];
      //alert(`rootPredicate | ${JSON.stringify(topEle)} | ${topIdx}`);
      if (topEle.predicates) { //nested predicate object
        let qry = '';
        for (var subIdx=0; subIdx<topEle.predicates.length; subIdx++) {
          let subEle = topEle.predicates[subIdx];
          console.log(`predicateToQueries | subPredicate | ${JSON.stringify(subEle)} | ${subIdx}`);
          if ('or' == topEle.type.toLowerCase()) {
            if ('in' == subEle.type.toLowerCase()) {
              for (var valIdx=0; valIdx<subEle.values.length; valIdx++) {
                if (includeFilter(xClud, subEle.key, subEle.values[valIdx])) {
                  //qrys.push(`${subEle.key}=${subEle.values[valIdx]}`); //add multiple query array-elements for sub-predicates' sub-values
                  qry += `${subEle.key}=${subEle.values[valIdx]}&`; //multiple ANDs for the same key treated as ORs string sub-predicates' values together as '&' values in one query
                }
              }
            } else {
              if (includeFilter(xClud, subEle.key, subEle.value)) {
                qrys.push(`${subEle.key}=${subEle.value}`); //add multiple query array-elements for sub-predicates, OR conditions
              }
            }
          } else if ('and' == topEle.type.toLowerCase()) {
            if ('in' == subEle.type.toLowerCase()) {
              for (var valIdx=0; valIdx<subEle.values.length; valIdx++) {
                if (includeFilter(xClud, subEle.key, subEle.values[valIdx])) {
                  qry += `${subEle.key}=${subEle.values[valIdx]}&`; //string sub-predicates' values together as '&' values in one query
                }
              }
            } else {
              if (includeFilter(xClud, subEle.key, subEle.value)) {
                qry += `${subEle.key}=${subEle.value}&`; //string sub-predicates together as '&' values in one query
              }
            }
          }
        }
        if (qry) {qrys.push(qry);} //add single query array-element for 'and' sub-predicate
      } else {
        console.log(`predicateToQueries topEle type:${topEle.type} key:${topEle.key} values:`);
        if ('in' == topEle.type.toLowerCase()) {
          console.log(topEle.values);
          let qry = '';
          for (var valIdx=0; valIdx<topEle.values.length; valIdx++) {
            if (includeFilter(xClud, topEle.key, topEle.values[valIdx])) {
              qry += `${topEle.key}=${topEle.values[valIdx]}&`; //multiple ANDs for the same key treated as ORs string sub-predicates' values together as '&' values in one query
            }
          }
          qrys.push(qry);
        } else {
        console.log(topEle.value);
        if (includeFilter(xClud, topEle.key, topEle.value)) {
          qrys.push(`${topEle.key}=${topEle.value}`);
        }
      }
    }
    }
  }
  return qrys;
}

//xClud can be true/false or named searchTerms like 'taxonKey|scientificName' 
function includeFilter(xClud, key, value) {
  let xc = false;
  if (typeof(xClud) == "boolean") {xc = (xClud && (key.includes('taxonKey') || key.includes('scientificName')));}
  else {xc = (xClud && (xClud.includes(key)));} //xClud can be concatenated field names like 'taxonKey|taxonName'
  if (xc) {
    console.log(`predicateToQueries excluded ${key}=${value}`);
  }
  return xc ? false : true;  
}