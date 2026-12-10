import { writeFile } from 'node:fs/promises';

const lines = `Internet Archive|Internet Archive|https://archive.org|Movies and moving image archive|Global
Wikimedia Commons|Wikimedia Foundation community repository|https://commons.wikimedia.org|Openly licensed video files|Global
NASA Image and Video Library|NASA|https://images.nasa.gov|Spaceflight and science video|United States
Library of Congress National Screening Room|Library of Congress|https://www.loc.gov/film-and-videos/|Film and television collections|United States
National Archives Catalog|U.S. National Archives and Records Administration|https://catalog.archives.gov|Government audiovisual records|United States
Smithsonian Open Access|Smithsonian Institution|https://www.si.edu/openaccess|Museum audiovisual and educational media|United States
Prelinger Archives|Rick Prelinger / Internet Archive|https://archive.org/details/prelinger|Ephemeral and educational films|United States
UCLA Film and Television Archive|University of California Los Angeles|https://www.cinema.ucla.edu|Film and television archive|United States
USC Hugh M. Hefner Moving Image Archive|University of Southern California|https://cinema.usc.edu/archives/|Moving image archive|United States
Northeast Historic Film|Northeast Historic Film|https://oldfilm.org|Regional and amateur films|United States
Academy Film Archive|Academy of Motion Picture Arts and Sciences|https://www.oscars.org/film-archive|Film preservation collections|United States
Museum of Modern Art Film Collection|Museum of Modern Art|https://www.moma.org/collection/film|Artist and experimental film|United States
National Film Preservation Foundation|National Film Preservation Foundation|https://www.filmpreservation.org|Preserved American films|United States
C-SPAN Video Library|C-SPAN|https://www.c-span.org/|Public affairs recordings|United States
NASA Technical Reports and Image Archive|NASA|https://ntrs.nasa.gov|Science and mission audiovisual material|United States
National Science Foundation Multimedia Gallery|National Science Foundation|https://www.nsf.gov/news/mmg/|Science and research video|United States
USGS Multimedia Gallery|U.S. Geological Survey|https://www.usgs.gov/products/multimedia-gallery|Earth science media|United States
NOAA Fisheries Media Library|National Oceanic and Atmospheric Administration|https://www.fisheries.noaa.gov/resources/multimedia|Ocean and wildlife video|United States
U.S. Fish and Wildlife Service Video|U.S. Fish and Wildlife Service|https://www.fws.gov/media|Wildlife and conservation video|United States
National Park Service Multimedia|National Park Service|https://www.nps.gov/media|Park and natural history video|United States
Public.Resource.Org|Public.Resource.Org|https://public.resource.org|Government and public-interest audiovisual|United States
Canadian National Film Board|National Film Board of Canada|https://www.nfb.ca|Documentary and animation|Canada
Library and Archives Canada|Library and Archives Canada|https://www.bac-lac.gc.ca|Audiovisual heritage|Canada
Archives of Ontario|Archives of Ontario|https://www.archives.gov.on.ca|Provincial audiovisual records|Canada
Glenbow Archives|Glenbow Museum|https://www.glenbow.org|Western Canadian moving images|Canada
CBC Archives|Canadian Broadcasting Corporation|https://www.cbc.ca/archives|Broadcast news and programs|Canada
Canadian Museum of History|Canadian Museum of History|https://www.historymuseum.ca|Canadian cultural and historical media|Canada
British Film Institute Player|British Film Institute|https://player.bfi.org.uk|British film and television|United Kingdom
BFI National Archive|British Film Institute|https://www.bfi.org.uk/bfi-national-archive|Film and television archive|United Kingdom
British Pathé|British Pathé|https://www.britishpathe.com|Newsreels and historical footage|United Kingdom
Imperial War Museums Collections|Imperial War Museums|https://www.iwm.org.uk/collections|War history audiovisual|United Kingdom
The National Archives UK|The National Archives|https://www.nationalarchives.gov.uk|Government film records|United Kingdom
British Library Sound and Moving Image|British Library|https://www.bl.uk/collection-guides/sound-and-moving-image|Broadcast and cultural recordings|United Kingdom
Wellcome Collection|Wellcome Trust|https://wellcomecollection.org|Medical and social history film|United Kingdom
National Library of Scotland Moving Image Archive|National Library of Scotland|https://movingimage.nls.uk|Scottish film and television|United Kingdom
National Library of Wales Screen and Sound Archive|National Library of Wales|https://www.library.wales/collections/photographs-and-visual-images|Welsh audiovisual heritage|United Kingdom
National Archives of Scotland|National Records of Scotland|https://www.nrscotland.gov.uk|Historical records and film|United Kingdom
National Archives of Australia|National Archives of Australia|https://www.naa.gov.au|Government and national history footage|Australia
National Film and Sound Archive|National Film and Sound Archive of Australia|https://www.nfsa.gov.au|Australian film, television and sound|Australia
Screen Australia Digital Learning|Screen Australia|https://www.screenaustralia.gov.au|Australian screen culture|Australia
State Library Victoria Moving Image|State Library Victoria|https://www.slv.vic.gov.au|Australian documentary and local history|Australia
Australian War Memorial Film Archive|Australian War Memorial|https://www.awm.gov.au/collection/film|Military history film|Australia
Archives New Zealand|Archives New Zealand|https://www.archway.archives.govt.nz|Government audiovisual records|New Zealand
Ngā Taonga Sound & Vision|Ngā Taonga Sound & Vision|https://www.ngataonga.org.nz|New Zealand moving image and sound|New Zealand
New Zealand Film Commission|New Zealand Film Commission|https://www.nzfilm.co.nz|New Zealand cinema|New Zealand
National Film Archive of Japan|National Film Archive of Japan|https://www.nfaj.go.jp|Japanese film heritage|Japan
National Archives of the Philippines|National Archives of the Philippines|https://nationalarchives.gov.ph|Filipino government audiovisual records|Philippines
NHK Archives|Japan Broadcasting Corporation|https://www.nhk.or.jp/archives/|Japanese broadcast heritage|Japan
Japan Foundation Film Library|Japan Foundation|https://www.jpf.go.jp|Japanese cinema and cultural films|Japan
National Film Archive of India|National Film Archive of India|https://nfai.nfdcindia.com|Indian cinema and newsreels|India
Films Division Archives|National Film Development Corporation of India|https://filmsdivision.nfdcindia.com|Documentary and newsreel films|India
Prasar Bharati Archives|Prasar Bharati|https://prasarbharati.gov.in|Indian public broadcasting archive|India
National Archives of India|National Archives of India|https://nationalarchives.nic.in|Government and historical audiovisual|India
National Archives of Singapore|National Archives of Singapore|https://www.nas.gov.sg|Singapore audiovisual heritage|Singapore
National Library Board Singapore|National Library Board Singapore|https://www.nlb.gov.sg|Singapore media collections|Singapore
Asian Film Archive|Asian Film Archive|https://www.asianfilmarchive.org|Asian cinema preservation|Singapore
National Film Archive of Korea|Korean Film Archive|https://www.koreafilm.or.kr|Korean cinema and moving image|South Korea
Korean Film Archive KMDb|Korean Film Archive|https://www.kmdb.or.kr|Korean film database and clips|South Korea
Taiwan Film and Audiovisual Institute|Taiwan Film and Audiovisual Institute|https://www.tfai.org.tw|Taiwanese film and audiovisual heritage|Taiwan
Hong Kong Film Archive|Leisure and Cultural Services Department|https://www.filmarchive.gov.hk|Hong Kong cinema and oral history|Hong Kong
Chinese Film Archive|China Film Archive|https://www.cfa.org.cn|Chinese film heritage|China
Thai Film Archive|Thai Film Archive|https://www.fapot.or.th|Thai film heritage|Thailand
National Film Development Corporation Malaysia|FINAS|https://www.finas.gov.my|Malaysian cinema and video|Malaysia
Indonesian National Archives|Arsip Nasional Republik Indonesia|https://anri.go.id|Indonesian government audiovisual|Indonesia
Cinematheque of Indonesia|Sinematek Indonesia|https://www.sinematek.or.id|Indonesian film heritage|Indonesia
Vietnam Film Institute|Vietnam Film Institute|https://vienphim.org.vn|Vietnamese cinema and newsreels|Vietnam
Myanmar Film Archive|Myanmar Film Archive|https://myanmarfilminstitute.org|Myanmar film preservation|Myanmar
European Film Gateway|European Film Gateway|https://www.europeanfilmgateway.eu|European film archive search portal|Europe
EUscreen|EUscreen Foundation|https://euscreen.eu|European television heritage|Europe
Europeana|Europeana Foundation|https://www.europeana.eu|Aggregated European cultural heritage|Europe
Deutsche Kinemathek|Deutsche Kinemathek|https://www.deutsche-kinemathek.de|German film and television heritage|Germany
German Federal Archives Film|Bundesarchiv|https://www.bundesarchiv.de|German government film records|Germany
DFF German Film Institute and Film Museum|DFF|https://www.dff.film|German film archive and collections|Germany
Deutsche Welle Archive|Deutsche Welle|https://www.dw.com|International German broadcasting|Germany
ARD Retro|ARD|https://www.ard.de/retro|Historical German television|Germany
ZDF Archive|ZDF|https://www.zdf.de|German public television|Germany
Austrian Film Museum|Austrian Film Museum|https://www.filmmuseum.at|Austrian and international cinema|Austria
Austrian Mediathek|Technisches Museum Wien|https://www.mediathek.at|Austrian audiovisual heritage|Austria
Cinémathèque suisse|Cinémathèque suisse|https://www.cinematheque.ch|Swiss film heritage|Switzerland
Memobase|Memoriav|https://memobase.ch|Swiss audiovisual heritage portal|Switzerland
Eye Filmmuseum|Eye Filmmuseum|https://www.eyefilm.nl|Dutch film archive and cinema|Netherlands
Netherlands Institute for Sound and Vision|Netherlands Institute for Sound and Vision|https://www.beeldengeluid.nl|Dutch broadcast archive|Netherlands
Dutch National Archives|Nationaal Archief|https://www.nationaalarchief.nl|Dutch government audiovisual|Netherlands
Danish Film Institute|Danish Film Institute|https://www.dfi.dk|Danish film heritage|Denmark
Swedish Film Institute|Swedish Film Institute|https://www.filminstitutet.se|Swedish film heritage|Sweden
Swedish National Library Audiovisual|National Library of Sweden|https://www.kb.se|Swedish audiovisual collections|Sweden
National Audiovisual Institute Finland|KAVI|https://kavi.fi|Finnish film and television|Finland
National Library of Finland|National Library of Finland|https://www.kansalliskirjasto.fi|Finnish audiovisual and cultural records|Finland
National Library of Norway|National Library of Norway|https://www.nb.no|Norwegian film and media|Norway
Norwegian Film Institute|Norwegian Film Institute|https://www.nfi.no|Norwegian cinema|Norway
Icelandic Film Archive|Icelandic Film Centre|https://www.icelandicfilmcentre.is|Icelandic cinema|Iceland
Irish Film Institute Irish Film Archive|Irish Film Institute|https://ifi.ie/archive/|Irish cinema and newsreels|Ireland
National Archives of Ireland|National Archives of Ireland|https://www.nationalarchives.ie|Irish government audiovisual|Ireland
Cinemateca Portuguesa|Cinemateca Portuguesa|https://www.cinemateca.pt|Portuguese film heritage|Portugal
Filmoteca Española|Instituto de la Cinematografía y de las Artes Audiovisuales|https://www.cultura.gob.es/cultura/areas/cine/mc/fe.html|Spanish film archive|Spain
Filmoteca de Catalunya|Filmoteca de Catalunya|https://www.filmoteca.cat|Catalan film heritage|Spain
Instituto Luce Cinecittà Archive|Istituto Luce Cinecittà|https://www.archivioluce.com|Italian newsreels and documentary|Italy
Cineteca di Bologna|Fondazione Cineteca di Bologna|https://www.cinetecadibologna.it|Italian cinema and restoration|Italy
Cineteca Nazionale|Centro Sperimentale di Cinematografia|https://www.fondazionecsc.it|Italian film heritage|Italy
CNC French Film Archive|Centre national du cinéma et de l'image animée|https://www.cnc.fr|French film heritage|France
INA France|Institut national de l'audiovisuel|https://www.ina.fr|French television and radio archive|France
Cinémathèque française|Cinémathèque française|https://www.cinematheque.fr|French cinema|France
Gaumont Pathé Archives|Gaumont Pathé Archives|https://www.gaumontpathearchives.com|French and international newsreels|France
ECPAD|Établissement de communication et de production audiovisuelle de la Défense|https://www.ecpad.fr|French military audiovisual archives|France
National Audiovisual Institute Poland|Filmoteka Narodowa – Instytut Audiowizualny|https://www.fina.gov.pl|Polish film and audiovisual heritage|Poland
Czech National Film Archive|Národní filmový archiv|https://nfa.cz|Czech film heritage|Czechia
Slovak Film Institute|Slovak Film Institute|https://www.skcinema.sk|Slovak cinema and audiovisual|Slovakia
Hungarian National Film Institute|National Film Institute Hungary|https://filmarchiv.hu|Hungarian film heritage|Hungary
Austrian Film Archive|Filmarchiv Austria|https://www.filmarchiv.at|Austrian film preservation|Austria
Croatian Cinematheque|Croatian State Archives|https://www.hda.hr|Croatian film heritage|Croatia
Slovenian Cinematheque|Slovenian Cinematheque|https://www.kinoteka.si|Slovenian film heritage|Slovenia
Bulgarian National Film Archive|Bulgarian National Film Archive|https://bnf.bg|Bulgarian film heritage|Bulgaria
Romanian National Film Archive|Arhiva Națională de Filme|https://www.anf.gov.ro|Romanian film heritage|Romania
Greek Film Archive|Greek Film Archive|https://tainiothiki.gr|Greek film heritage|Greece
National Film Archive of Serbia|Jugoslovenska kinoteka|https://www.kinoteka.org.rs|Serbian and Yugoslav cinema|Serbia
Cinemateca Brasileira|Cinemateca Brasileira|https://www.gov.br/cinemateca|Brazilian film heritage|Brazil
Brazilian National Archives|Arquivo Nacional do Brasil|https://www.gov.br/arquivonacional|Brazilian government audiovisual|Brazil
INCAA Argentina|Instituto Nacional de Cine y Artes Audiovisuales|https://www.incaa.gob.ar|Argentine cinema|Argentina
Cinemateca Uruguaya|Cinemateca Uruguaya|https://cinemateca.org.uy|Uruguayan film heritage|Uruguay
Cineteca Nacional de Chile|Cineteca Nacional de Chile|https://www.cinetecanacional.cl|Chilean film heritage|Chile
Cineteca Nacional de México|Cineteca Nacional|https://www.cinetecanacional.net|Mexican cinema|Mexico
Señal Memoria|RTVC Sistema de Medios Públicos|https://www.senalmemoria.co|Colombian broadcasting archive|Colombia
Fundación Patrimonio Fílmico Colombiano|Fundación Patrimonio Fílmico Colombiano|https://www.patrimoniofilmico.org.co|Colombian film preservation|Colombia
Cinemateca de Cuba|Instituto Cubano del Arte e Industria Cinematográficos|https://www.icaic.cu|Cuban film heritage|Cuba
National Film Video and Sound Archives South Africa|National Film Video and Sound Archives|https://www.nfvsa.gov.za|South African audiovisual heritage|South Africa
South African Broadcasting Corporation Archives|SABC|https://www.sabc.co.za|South African broadcast heritage|South Africa
National Film and Video Foundation South Africa|NFVF|https://www.nfvf.co.za|South African film|South Africa
Kenya Film Archive|Kenya Film Commission|https://kenyafilmcommission.go.ke|Kenyan film and audiovisual|Kenya
Nigerian Film Corporation|Nigerian Film Corporation|https://nfc.gov.ng|Nigerian cinema|Nigeria
Moroccan Cinematheque|Cinémathèque Marocaine|https://www.ccm.ma|Moroccan cinema|Morocco
National Archives of Israel|Israel State Archives|https://www.archives.gov.il|Israeli government audiovisual|Israel
Palestine Film Institute|Palestine Film Institute|https://www.palestinefilminstitute.org|Palestinian film heritage|Palestine
Turkish Radio and Television Archive|TRT|https://www.trt.net.tr|Turkish broadcast archive|Türkiye
National Film Archive of Iran|National Film Archive of Iran|https://www.farabi.ir|Iranian cinema|Iran
National Archives of Japan|National Archives of Japan|https://www.archives.go.jp|Japanese government audiovisual|Japan
`;
const seedRows = lines.trim().split('\n').map(line => { const [name,operator,url,contentType,region] = line.split('|'); return {name,operator,url,contentType,region}; });
const globalSources = seedRows.filter(s => /Brazil|Argentina|Uruguay|Chile|Mexico|Colombia|Cuba|South Africa|Kenya|Nigeria|Morocco|Israel|Palestine|Türkiye|Iran/.test(s.region));
const seeds = [...seedRows.slice(0,84), ...globalSources].slice(0,100);
const data = seeds.map((s,i) => ({
  id:`SRC-${String(i+1).padStart(3,'0')}`,...s,
  platform:i===6?'Internet Archive':s.operator,
  discovery:{method:i===0?'Internet Archive Advanced Search API + metadata':i===1?'MediaWiki Action API + search':'Browse/search portal; machine endpoint not verified',apiFeedSearchUrl:i===0?'https://archive.org/advancedsearch.php':i===1?'https://commons.wikimedia.org/w/api.php':'',
    metadataAndRuntime:i===0?'Item metadata API returns files; per-item runtime/format must be read and retested':'File metadata available; duration/runtime endpoint not yet verified',
    directHttpsBrowserPlayback:i===0?'HTTPS archive.org/download files; browser playback not yet validated for this inventory':'upload.wikimedia.org HTTPS direct files; browser playback not yet validated for this inventory'},
  rights:{licenseStatus:'Unknown at source level; inspect each asset and underlying/third-party rights',termsUrl:'',termsStatus:'Not reviewed for this project; do not redistribute until checked'},
  safeStreamReview:{status:'not reviewed',requirement:'Review all audio/video plus available metadata and categories against the local Safe-Stream policy before any item can be approved.'},
  review:{catalogStatus:'catalogued-candidate',adapterStatus:'inactive',testedAt:'',notes:'Organization/site identified as a candidate; technical endpoint, format, terms, and rights remain unverified.'}
}));
data[0].discovery={method:'Internet Archive Advanced Search API + item metadata API',apiFeedSearchUrl:'https://archive.org/advancedsearch.php',metadataAndRuntime:'Live API verified; item files include duration/size/format metadata, but uploader-provided rights are not independently verified.',directHttpsBrowserPlayback:'Direct HTTPS archive.org/download links are supported; byte-range response checked for a concrete candidate, browser decoder compatibility remains file-specific.'};
data[0].rights={licenseStatus:'Per-item only; uploader license metadata is a signal, never source-wide clearance.',termsUrl:'https://archive.org/about/terms.php',termsStatus:'Terms page recorded; item rights remain independently unverified.'};
data[0].safeStreamReview={status:'not reviewed per asset',requirement:'Metadata filter plus complete human review of the specific full-length video and audio before any approval.'};
data[0].review={catalogStatus:'verified-source',adapterStatus:'active-manual-rate-limited',testedAt:'2026-11-01',notes:'Existing adapter; search capped at 10 items/start, sequential metadata reads with delay, global local search limiter; candidate approval remains manual.'};
data[1].discovery={method:'MediaWiki Action API search + imageinfo/videoinfo metadata',apiFeedSearchUrl:'https://commons.wikimedia.org/w/api.php',metadataAndRuntime:'Live API verified; videoinfo.duration supplies runtime and derivatives expose codec/bitrate candidates.',directHttpsBrowserPlayback:'Direct upload.wikimedia.org HTTPS files and transcodes verified; browser decoder compatibility is file/codec-specific.'};
data[1].rights={licenseStatus:'Per-file license/rights metadata only; inspect file page and all embedded/third-party rights.',termsUrl:'https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use',termsStatus:'Wikimedia API terms recorded; file license varies by item.'};
data[1].safeStreamReview={status:'not reviewed per asset',requirement:'Metadata filter plus complete human review of the specific full-length video and audio before any approval.'};
data[1].review={catalogStatus:'verified-source',adapterStatus:'active-manual-rate-limited',testedAt:'2026-11-01',notes:'Existing adapter; query cap 100 metadata rows/start, per-source limiter, deduplication, all candidates blocked until item-level content/rights review.'};
data[2].discovery={method:'NASA Image and Video Library search + asset manifest + metadata.json API',apiFeedSearchUrl:'https://images-api.nasa.gov/search',metadataAndRuntime:'Live API verified; per-item asset manifest and metadata.json resolve duration, language, and resolution when present.',directHttpsBrowserPlayback:'Direct HTTPS video/mp4 assets from images-assets.nasa.gov verified with HTTP 200; browser playback and rights check per asset.'};
data[2].rights={licenseStatus:'NASA media guidelines reserve third-party, identifiable-person and endorsement restrictions; per-asset manual review required.',termsUrl:'https://www.nasa.gov/nasa-brand-center/images-and-media/',termsStatus:'NASA guidelines recorded; individual content and Twitch/Kick rights check required per asset.'};
data[2].safeStreamReview={status:'not reviewed per asset',requirement:'Metadata filter plus complete human review of video/audio and third-party/platform rights before approval.'};
data[2].review={catalogStatus:'verified-source',adapterStatus:'active-manual-rights-review',testedAt:'2026-12-09',notes:'NASA adapter unlocked for search, staging, manual review, and approved playback.'};
data[6].discovery={method:'Internet Archive Advanced Search API (collection:prelinger) + item metadata API',apiFeedSearchUrl:'https://archive.org/advancedsearch.php',metadataAndRuntime:'Live API verified within collection:prelinger.',directHttpsBrowserPlayback:'Direct HTTPS archive.org/download links checked per item.'};
data[6].rights={licenseStatus:'Per-item only within Prelinger collection; separate rights may apply to catalog descriptions.',termsUrl:'https://archive.org/about/terms.php',termsStatus:'Terms recorded; item rights remain individually checked.'};
data[6].safeStreamReview={status:'not reviewed per asset',requirement:'Metadata filter plus full-length human review before approval.'};
data[6].review={catalogStatus:'verified-source',adapterStatus:'active-manual-rate-limited',testedAt:'2026-11-02',notes:'Prelinger collection adapter.'};
data.push(
  {
    id:'SRC-101',
    name:'CCC media.ccc.de',
    operator:'Chaos Computer Club',
    url:'https://media.ccc.de',
    contentType:'Conference recordings and lectures',
    region:'Germany',
    platform:'media.ccc.de',
    discovery:{method:'CCC public events search API + event recordings API',apiFeedSearchUrl:'https://api.media.ccc.de/public/events/search',metadataAndRuntime:'API duration and release_date provided per recording.',directHttpsBrowserPlayback:'Direct HTTPS MP4 recordings verified with byte ranges.'},
    rights:{licenseStatus:'No item-level license in API metadata (not a structured API field); inspect video or contact organizer.',termsUrl:'https://media.ccc.de/about.html',termsStatus:'CCC notes license is shown in individual recording or metadata.'},
    safeStreamReview:{status:'not reviewed per asset',requirement:'Manual license, third-party, music and full content review required.'},
    review:{catalogStatus:'verified-source',adapterStatus:'active-manual-rights-review',testedAt:'2026-11-02',notes:'CCC adapter.'}
  },
  {
    id:'SRC-102',
    name:'Blender Open Movies',
    operator:'Blender Foundation / Blender Studio',
    url:'https://studio.blender.org/films/',
    contentType:'Open-source animated short films',
    region:'Netherlands',
    platform:'Blender Studio / PeerTube',
    discovery:{method:'Blender Studio official films + PeerTube API',apiFeedSearchUrl:'https://video.blender.org/api/v1/videos',metadataAndRuntime:'Three official open movie titles checked with <20m short-film exception.',directHttpsBrowserPlayback:'Direct HTTPS MP4 streams verified.'},
    rights:{licenseStatus:'Official film pages state CC BY 3.0 while video API says Unknown; film page and API field stored separately.',termsUrl:'https://studio.blender.org/films/',termsStatus:'Film page license evidence requires manual verification.'},
    safeStreamReview:{status:'not reviewed per asset',requirement:'Manual rights and content review required.'},
    review:{catalogStatus:'verified-source',adapterStatus:'active-manual-rights-review',testedAt:'2026-11-02',notes:'Blender Open Movies adapter.'}
  }
);
const verifiedCount = data.filter(x=>x.review.catalogStatus==='verified-source').length;
const broadcastCandidateCount = data.filter(x=>x.review.adapterStatus.startsWith('active-') && x.review.adapterStatus!=='active-discovery-only').length;
await writeFile(new URL('../data/source-catalog.json',import.meta.url),JSON.stringify({catalogVersion:1,targetSources:data.length,cataloguedCount:data.length,verifiedSourceCount:verifiedCount,broadcastCandidateAdapterCount:broadcastCandidateCount,activeAdapterCount:data.filter(x=>x.review.adapterStatus==='active-manual-rate-limited').length,updatedAt:'2026-11-02',policy:'Candidate rows are research leads, not integrations or rights clearance. Unverified URLs/endpoints/terms are explicitly pending.',sources:data},null,2)+'\n');
console.log(`wrote ${data.length} catalog entries`);
