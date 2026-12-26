(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomeBaseHeat = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PALETTES = {
    classic: [[0,[10,66,92]],[.12,[16,158,120]],[.27,[62,196,73]],[.42,[255,220,42]],[.57,[255,146,31]],[.7,[247,52,49]],[.82,[235,38,128]],[.92,[190,39,214]],[1,[133,62,255]]],
    purple_blue_white: [[0,[67,29,126]],[.18,[104,56,196]],[.38,[70,91,225]],[.58,[31,146,255]],[.76,[112,205,255]],[.9,[205,239,255]],[1,[255,255,255]]],
    ocean: [[0,[5,42,92]],[.2,[8,88,165]],[.42,[0,157,210]],[.64,[39,211,224]],[.82,[126,242,231]],[1,[225,255,250]]],
    sunset: [[0,[255,220,74]],[.2,[255,170,50]],[.42,[255,105,54]],[.64,[238,61,126]],[.82,[189,57,190]],[1,[111,55,212]]],
    ember: [[0,[74,47,111]],[.16,[111,49,156]],[.32,[174,54,139]],[.48,[224,73,94]],[.64,[246,123,55]],[.8,[250,181,48]],[1,[255,230,112]]],
    mint: [[0,[8,72,83]],[.2,[7,125,126]],[.42,[17,173,139]],[.64,[76,213,133]],[.82,[164,240,142]],[1,[235,255,213]]],
    ice: [[0,[16,35,74]],[.2,[24,74,142]],[.42,[45,126,210]],[.64,[101,185,240]],[.82,[183,229,255]],[1,[255,255,255]]],
    aurora: [[0,[53,36,92]],[.25,[54,72,136]],[.5,[22,140,145]],[.75,[95,220,185]],[1,[181,255,225]]],
    violet_rose: [[0,[56,35,89]],[.25,[108,53,139]],[.5,[188,85,159]],[.75,[242,168,211]],[1,[255,240,247]]],
    blue_gold: [[0,[21,57,101]],[.25,[32,97,159]],[.5,[48,153,203]],[.75,[170,212,188]],[1,[255,240,166]]],
    coral_sand: [[0,[82,45,77]],[.25,[153,68,94]],[.5,[231,123,102]],[.75,[249,186,139]],[1,[255,240,196]]],
    teal_lime: [[0,[7,78,89]],[.25,[13,128,123]],[.5,[42,184,146]],[.75,[151,223,121]],[1,[237,255,168]]],
    royal_ice: [[0,[39,43,115]],[.25,[78,84,175]],[.5,[141,147,230]],[.75,[197,211,248]],[1,[248,250,255]]],
    custom: [[0,[104,56,196]],[.5,[31,146,255]],[1,[255,255,255]]],
    monochrome: [[0,[43,54,63]],[.2,[70,84,94]],[.42,[107,122,132]],[.64,[151,166,176]],[.82,[205,216,223]],[1,[255,255,255]]],
    city_heat: [[0,[48,68,127]],[.18,[66,87,165]],[.38,[94,76,153]],[.55,[141,63,116]],[.74,[187,54,80]],[1,[222,49,55]]]
  };
  let activePalette = 'classic';
  const RADII_KM = {
    school: 1.45, k12: 1.45, university: 1.8, transit: 2.1, event: 1.7, nightlife: 1.2,
    restaurant: 1.15, hotel: 1.5, attraction: 1.6,
    medical: 1.55, neighborhood: 1.65, shopping: 1.8, warehouse: 1.3
  };
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const HEAT_OPACITY_GAIN = 1.2;
  function anchoredGridOrigin(position, geographicAnchor, step) {
    return geographicAnchor + Math.floor((position - geographicAnchor) / step) * step;
  }

  function setPalette(name) {
    if (!Object.prototype.hasOwnProperty.call(PALETTES, name)) return activePalette;
    activePalette = name;
    return activePalette;
  }

  function getCustomColors() {
    return PALETTES.custom.map(stop => '#' + stop[1].map(channel => channel.toString(16).padStart(2, '0')).join(''));
  }

  function setCustomColors(colors) {
    if (!Array.isArray(colors) || colors.length !== 3 ||
        !colors.every(color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) return null;
    PALETTES.custom = colors.map((color, index) => [index / 2, [1,3,5].map(offset => parseInt(color.slice(offset, offset + 2), 16))]);
    return getCustomColors();
  }

  function colorAt(level) {
    const value = clamp(Number(level) || 0, 0, 1);
    const STOPS = PALETTES[activePalette];
    let low = STOPS[0], high = STOPS[STOPS.length - 1];
    for (let i = 1; i < STOPS.length; i++) {
      if (value <= STOPS[i][0]) { low = STOPS[i - 1]; high = STOPS[i]; break; }
    }
    const t = (value - low[0]) / (high[0] - low[0] || 1);
    const eased = t * t * (3 - 2 * t);
    return low[1].map((channel, i) => Math.round(channel + (high[1][i] - channel) * eased));
  }

  function historicalPriorForSource(source,when,historyApi){
    if(!historyApi)return 0;
    // Name matches are Baltimore-only (older captures carry names, not coordinates);
    // coordinate captures apply wherever they were observed.
    if(source.lat<38.8||source.lat>39.75||source.lon< -77.3||source.lon> -75.9)return historyApi.forecastAt?historyApi.forecastAt(Number(source.lat),Number(source.lon),when).strength:0;
    const named=Math.max(...[source.heatAreaName,source.name].filter(Boolean).map(name=>historyApi.forecastFor(name,when,true).strength),0);
    return Math.max(named,historyApi.forecastAt?historyApi.forecastAt(Number(source.lat),Number(source.lon),when).strength:0);
  }
// Event let-out profile, calibrated on Ravens vs. Bengals at M&T Bank Stadium,
// Sun Oct 25 2026 (1:00 PM kickoff, final about 4:10 PM): Uber bonuses peaked
// across downtown, the harbor and the west side 20-100 minutes after the final
// whistle (+$9.50 to +$16), were still +$9.25 at 6:07 PM and faded by 6:39 PM.
// Large venues therefore keep a longer, wider departure window than small ones.
  const LET_OUT={stadium:{exitMinutes:150,peakFrom:10,peakTo:100,footprintKm:3.5},arena:{exitMinutes:90,peakFrom:5,peakTo:60,footprintKm:2.25},venue:{exitMinutes:60,peakFrom:0,peakTo:60,footprintKm:0}};
  function venueClass(source){
    const text=(String(source.venue||'')+' '+String(source.name||'')).toLowerCase().replace(/&/g,' ').replace(/\s+/g,' '),count=Number(source.expectedAttendance);
    if(/m t bank stadium|camden yards|oriole park|metlife stadium|yankee stadium|citi field|nationals park|northwest stadium|fedex field|lincoln financial field|citizens bank park/.test(text)||count>=30000)return 'stadium';
    if(/cfg bank arena|capital one arena|madison square garden|barclays center|prudential center|ubs arena|wells fargo center|\barena\b/.test(text)||count>=8000)return 'arena';
    return 'venue';
  }
  function letOutProfile(source){return {venueClass:venueClass(source),...LET_OUT[venueClass(source)]};}
  // 0..1 departure strength at `when`; 0 outside the window.
  function letOutStrength(source,when){
    const end=Date.parse(source.eventEnd||''),time=+new Date(when);if(!Number.isFinite(end)||source.eventEndEstimated||!Number.isFinite(time))return 0;
    const p=letOutProfile(source),min=(time-end)/60000;if(min<0||min>=p.exitMinutes)return 0;
    if(min<p.peakFrom)return .6+.4*min/p.peakFrom;if(min<=p.peakTo)return 1;return Math.max(0,1-(min-p.peakTo)/(p.exitMinutes-p.peakTo));
  }
  // Confirmed schedules: a school with published bell times inside its drop-off or
  // pickup window, or a verified shift site (Amazon, hospital) at a shift change.
  // These are known demand, so they draw like a dated event (thick orange/red),
  // not like faint background context. 0..1 window strength; 0 outside it.
  function scheduledWindow(source,when){
    const P=globalThis.HomeBaseRoutePolicy,parts=typeof globalThis.marketParts==='function'?globalThis.marketParts(new Date(when)):null;
    if(!P||!parts||!source||source.eventStart)return 0;
    const tags=source.tags||{},hour=parts.hour+new Date(when).getMinutes()/60;
    try{
      if((source.cat==='school'||source.cat==='k12')&&(source.schoolEnd||tags.schoolEnd||tags.bellSource))return clamp(P.schoolWeight(source,{day:parts.day,hour},new Date(when))/8,0,1);
      if((tags.employerSite||P.amazonSite?.(source)&&P.warehouse(source))&&!tags.siteClosed)return clamp(P.workerWeight(source,{day:parts.day,hour})/8,0,1);
    }catch{}
    return 0;
  }
  function currentEvidence(source, when, now = Date.now()) {
    const tags=source.tags||{},time=+new Date(when);
    if(tags.historicalPrior)return 'history';
    // Boost+ offers the driver signed up for are confirmed pay, drawn like a live surge.
    if(tags.holidayEvent){const s=Date.parse(tags.holidayStart),e=Date.parse(tags.holidayEnd);return time>=s&&time<e?'event':'modeled';}
    if(tags.confirmedBoost){const s=Date.parse(tags.boostStart),e=Date.parse(tags.boostEnd);return time>=s-15*60000&&time<e?'surge':'modeled';}
    const sampled=Date.parse(tags.providerSampledAt||'');
    if(tags.providerSignal&&Number.isFinite(sampled)&&now>=sampled&&now-sampled<=25*60000&&Math.abs(time-sampled)<=25*60000&&Number.isFinite(Number(tags.uberSurgeMultiplier)))return Number(tags.uberSurgeMultiplier)>1?'surge':'current';
    const fetchedActivity=Date.parse(tags.sourceFetchedAt||''),flightHour=Date.parse(tags.flightHour||'');
    if(tags.airportActivity&&Number.isFinite(fetchedActivity)&&now>=fetchedActivity&&now-fetchedActivity<=25*60000&&time>=flightHour&&time<flightHour+3600000&&Number(tags.arrivals)>0)return 'activity';
    const start=+new Date(source.eventStart||NaN),end=+new Date(source.eventEnd||NaN);
    if((tags.providerEvent||tags.liveEvent||tags.publicCalendar||source.verifiedEvent===true)&&Number.isFinite(start)&&!source.allDay&&!source.virtual&&!source.private&&!tags.allDay&&!tags.virtual&&!tags.private&&!/cancel|postpon|completed|post$/i.test(source.eventState||source.status||'')){
      const fetched=Date.parse(source.fetchedAt||tags.sourceFetchedAt||tags.fetchedAt||'');
      if(Number.isFinite(fetched)&&(now-fetched>24*3600000||fetched>now+5*60000))return 'modeled';
      if(time>=start-60*60000&&time<=start||Number.isFinite(end)&&end>start&&!source.eventEndEstimated&&time>=end&&time<end+letOutProfile(source).exitMinutes*60000)return 'event';
    }
    if(scheduledWindow(source,when)>0)return 'event';
    return 'modeled';
  }
  function smoothstep(a,b,x){const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);}
  // Evidence fades in with its own field strength, so the faint tail of a
  // live surge or event never switches a whole area to full color (no hard
  // square or oval edge where the evidence first becomes non-zero).
  function evidenceWeights(evidence={}){const event=clamp(Number(evidence.event)||0,0,1),surge=clamp(Number(evidence.surge)||0,0,1);return {event,surge,we:smoothstep(.01,.12,event),ws:smoothstep(.02,.45,surge)};}
  function evidenceLevel(value, weightedShade, evidence = {}) {
    const raw=compositeLevel(value,weightedShade),{event,surge,we,ws}=evidenceWeights(evidence);
    // Confirmed scheduled activity is demand context, not platform price surge.
    const base=Math.max(Math.min(raw,.57-.15*we),Math.min(raw,.78)*event);
    const target=Math.max(base,.78+.22*surge);
    return base+(target-base)*ws;
  }
  function evidenceOpacity(value,evidence = {}) {
    const {event,we,ws}=evidenceWeights(evidence);
    let ceiling=.38+((.35+.45*event)-.38)*we;
    ceiling+=(.8-ceiling)*ws;
    return Math.min(compositeOpacity(value),ceiling);
  }
  // One sighting is a faint reference. A place that surged on two or more dates at
  // this local time is drawn as predicted surge: green at the edge, yellow for a new
  // pattern, orange as it repeats and full red once it is established. Purple stays for live surge only.
  const PATTERN_FROM=.016;
  function patternHeat(prior){const t=clamp((prior-.016)/.264,0,1);return {level:.2+.5*Math.pow(t,.6),opacity:.84*Math.pow(t,.42)};}
  function composePixel(value,weightedShade,evidence={},history=0){
    // Fresh evidence wins even when it reports no surge.
    const prior=evidence.current>.12?0:clamp(Number(history)||0,0,.45),pattern=prior>PATTERN_FROM,heat=patternHeat(prior);
    if(value<.018)return pattern?heat:{level:.3,opacity:prior>.006?Math.min(.14,compositeOpacity(prior)):0};
    const {we,ws}=evidenceWeights(evidence),capBase=prior>.08?.7:.57,levelCap=capBase+(.78-capBase)*Math.max(we,ws)+.22*ws; // a live surge alone can reach full purple
    const level=evidenceLevel(value,weightedShade,evidence),opacity=evidenceOpacity(value,evidence);
    if(!pattern)return {level:Math.min(level+(prior>0?.04:0),levelCap),opacity:Math.min(opacity+(prior>0?.035:0),evidence.current>.12?.8:.38)};
    // A dated event or live reading on top of a pattern keeps whichever is stronger.
    return {level:Math.min(Math.max(level,heat.level)+.04,levelCap),opacity:Math.min(.86,Math.max(opacity,heat.opacity)+.03)};
  }
  function sourceStrength(source, when, scoreSource) {
    if(source.tags?.historicalPrior)return clamp(Number(source.tags.historicalPrior),0,.6);
    if(source.tags?.holidayEvent)return currentEvidence(source,when)==='event'?clamp(Number(source.tags.holidayStrength)||0,0,1):0;
    if(source.tags?.confirmedBoost)return currentEvidence(source,when)==='surge'?clamp(.55+(Number(source.tags.boostUsdPerHour)||0)/30,.55,1):0;
    const weight = Number(scoreSource(source, when));
    if (!Number.isFinite(weight) || weight <= 0) return 0;
    let strength = weight / 10;
    const tags = source.tags || {};
    if((tags.providerSignal||source.eventStart)&&currentEvidence(source,when)==='modeled')return 0;
    // Public points describe activity density, not verified ride requests. They
    // become useful when several nearby places overlap, without turning every
    // restaurant or school into a red hotspot by itself.
    if (tags.publicVenue) {
      const foodAmenity = String(tags.amenity || '').toLowerCase();
      const category = String(source.cat || '').toLowerCase();
      // Keep individual restaurants and cafes as faint context for passenger
      // rides, while letting nightlife, transit, universities and verified
      // events create visible demand fields. Fast food stays excluded upstream.
      const venueScale = {
        restaurant: .14, cafe: .14, nightlife: 1.28, event: 1.38,
        transit: .9, university: .72, shopping: .38, hotel: .36,
        medical: .3, school: .36, k12: .3, neighborhood: .48
      };
      strength *= venueScale[category] ?? (tags.place ? .28 : foodAmenity === 'fast_food' ? 0 : .24);
    }
    // Census-weighted neighborhood anchors supply a visible low-to-moderate base;
    // timed events, nightlife and other local signals create the stronger peaks.
    if (tags.areaCoverageAnchor) strength *= .42;
    if (tags.metroBaseline || tags.forecast) strength *= .85;
    // Confirmed school bells and shift changes draw at event strength.
    const scheduled=scheduledWindow(source,when);
    if(scheduled>0)return clamp(Math.max(strength,.65+.75*scheduled),0,1.6);
    // Event-size variation must survive normalization; background stays capped.
    return clamp(strength, 0, source.eventStart&&currentEvidence(source,when)==='event'?3:1.25);
  }

  function composeFields(signal,signalShade,background,backgroundShade,evidence={},history=0){
    // Background density cannot accumulate into a city-wide surge. Fresh
    // signals replace context inside their own geographically anchored field.
    const prior=evidence.current>.12?0:Math.max(0,Number(background)||0);
    const {we,ws}=evidenceWeights(evidence),live=Math.max(we,ws);
    const backgroundOnly=()=>{
      if(evidence.current>.12)return {level:0,opacity:0};
      // Retain local differences instead of clipping every busy POI to the
      // same yellow. Background context runs from faint green to soft yellow.
      const activity=prior/(prior+.18),shade=prior>0?clamp(backgroundShade/prior,0,1):0;
      const level=.14+.28*activity+.02*shade,opacity=Math.min(.34,activity*.34+clamp(history,0,.08));
      if(!(history>PATTERN_FROM))return {level,opacity};
      // The soft edge of a pattern grows out of the background instead of cutting a line in it.
      const known=composePixel(0,0,evidence,history),mix=smoothstep(0,.4,known.opacity);
      return {level:level+(known.level-level)*mix,opacity:Math.max(opacity,known.opacity)};
    };
    if(!signal&&!(we>0||ws>0))return backgroundOnly();
    const capped=Math.min(prior,.1),ratio=prior>0?capped/prior:0;
    const pixel=composePixel(signal+capped,signalShade+backgroundShade*ratio,evidence,history);
    const base=backgroundOnly();
    if(live<1){const known=evidence.current<=.12&&history>PATTERN_FROM?patternHeat(history):null,oc=Math.max(.18,base.opacity,known?known.opacity+.03:0),lc=known?Math.max(.45,known.level+.04):.45;pixel.opacity=Math.min(pixel.opacity,oc+(1-oc)*live);pixel.level=Math.min(pixel.level,lc+(1-lc)*live);}
    // The faint tail of a signal fades into the background layer instead of
    // replacing it at a visible edge.
    const w=Math.max(smoothstep(.004,.06,signal),live);
    if(w>=1)return pixel;
    const opacity=base.opacity*(1-w)+pixel.opacity*w;
    if(!opacity)return {level:pixel.level,opacity:0};
    return {level:(base.level*base.opacity*(1-w)+pixel.level*pixel.opacity*w)/opacity,opacity};
  }


  function areaIntensity(weightedValue) {
    return 1 - Math.exp(-Math.max(0, weightedValue) * 2.05);
  }

  function sourceShade(strength) {
    return clamp(areaIntensity((Number(strength) || 0) * .82), .035, 1);
  }

  function compositeLevel(value, weightedShade) {
    const amount = Math.max(0, Number(value) || 0);
    if (!amount) return 0;
    const localShade = (Number(weightedShade) || 0) / Math.max(amount, .0001);
    // Blend signal strength with nearby source density. The center of a
    // strong area reaches orange/red, while its fading edge naturally moves
    // through yellow and green instead of keeping one purple hue in a blob.
    const signalQuality = clamp((localShade - .025) / .58, 0, 1);
    const localActivity = 1 - Math.exp(-amount * 5.25);
    const intensity = clamp(localActivity * .72 + signalQuality * .28, 0, 1);
    return clamp(Math.pow(intensity, .78), .025, 1);
  }

  // Display-only gain: keep evidence, palette levels and geographic coverage
  // unchanged while making the Home overlay denser above the dark street map.
  function displayOpacity(value) {
    return 1 - Math.pow(1 - clamp(Number(value) || 0, 0, 1), 1.65);
  }

  function compositeOpacity(value) {
    // Keep locally scored demand legible above the dark basemap. Opacity still
    // falls to zero with the measured field, so this does not manufacture a
    // surrounding low-demand ring.
    return clamp(areaIntensity(Math.max(0, Number(value) || 0)) * 1.42 * HEAT_OPACITY_GAIN, 0, .84);
  }

  function sourceRadiusKm(category) {
    return RADII_KM[String(category || '').toLowerCase()] || 1.5;
  }

  // Routine schools stay on their block; a confirmed bell window spills onto the
  // surrounding streets where parents and students are picked up.
  function sourceInfluenceLimitKm(source,when){if(!['school','k12'].includes(source.cat)||source.eventStart)return Infinity;return when!=null&&scheduledWindow(source,when)>0?1.1:.4;}

  // Broader interpolation for modeled neighborhood context, not for live
  // surge/event evidence. Routine schools stay confined to their own block.
  function displayFootprintKm(source, evidence, when) {
    const compactSchool=['school','k12'].includes(source.cat)&&!source.eventStart;
    if(compactSchool&&when!=null&&scheduledWindow(source,when)>0)return .7;
    const base=sourceFootprintKm(source)*(evidence==='modeled'&&!compactSchool?1.4:1);
    // A big crowd leaving spreads across surrounding neighborhoods, not just the gate.
    if(evidence==='event'&&when!=null&&letOutStrength(source,when)>0)return Math.max(base,letOutProfile(source).footprintKm*Math.max(.7,letOutStrength(source,when)));
    return base;
  }

  function sourceFootprintKm(source) {
    const tags = source.tags || {};
    if(['school','k12'].includes(source.cat)&&!source.eventStart)return .25;
    if (tags.providerSignal) return 1.75;
    if (tags.confirmedBoost) return Number(tags.boostRadiusKm) || 1;
    if (tags.holidayEvent) return Number(tags.holidayRadiusKm) || 1.4;
    if (tags.metroBaseline) {
      // Community anchors represent an area, not a single address. Wider,
      // category-specific footprints connect county demand without turning it
      // into one city-centered oval.
      const metro = { neighborhood: 1.25, shopping: 1.15, transit: 1.25, restaurant: .8, university: 1.05, k12: .8, event: 1.35, hotel: .9, medical: .85 };
      return metro[source.cat] || .9;
    }
    if (tags.publicVenue) return source.cat === 'neighborhood' ? 1.0 : sourceRadiusKm(source.cat) * .62;
    if (source.cat === 'event') return 1.35;
    return sourceRadiusKm(source.cat);
  }

  // Geographically anchored value noise (Web Mercator world coordinates), so
  // heat edges are free-form like the provider maps and stay put while the
  // driver pans or zooms.
  function hash2(ix,iy){let h=(Math.imul(ix|0,374761393)+Math.imul(iy|0,668265263))|0;h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967295;}
  function valueNoise(x,y){const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy,u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy),a=hash2(ix,iy),b=hash2(ix+1,iy),c=hash2(ix,iy+1),d=hash2(ix+1,iy+1);return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;}
  function fractalNoise(x,y){return .52*valueNoise(x,y)+.3*valueNoise(x*2.07+17.3,y*2.07-9.1)+.18*valueNoise(x*4.3-3.7,y*4.3+5.9);}
  // Separable box blur used to melt overlapping layers into one surface.
  function boxBlur(data,width,height,radius){
    if(radius<1)return data;const tmp=new Float32Array(data.length),span=radius*2+1;
    for(let y=0;y<height;y++){let sum=0;const row=y*width;for(let x=-radius;x<=radius;x++)sum+=data[row+clamp(x,0,width-1)];for(let x=0;x<width;x++){tmp[row+x]=sum/span;sum+=data[row+Math.min(width-1,x+radius+1)]-data[row+Math.max(0,x-radius)];}}
    for(let x=0;x<width;x++){let sum=0;for(let y=-radius;y<=radius;y++)sum+=tmp[clamp(y,0,height-1)*width+x];for(let y=0;y<height;y++){data[y*width+x]=sum/span;sum+=tmp[Math.min(height-1,y+radius+1)*width+x]-tmp[Math.max(0,y-radius)*width+x];}}
    return data;
  }
  // Pointy-top hex grid in world kilometres (about H3 resolution 8, the cell size
  // visible at the edges of Uber's purple surge areas). Each hex takes the strongest
  // surge inside it; weak tails drop out, so edges follow whole hexes.
  const HEX_RADIUS_KM=.42;
  function hexCell(xKm,yKm,size){const a=Math.sqrt(3)/3/size,b=1/3/size,c=2/3/size;let x=a*xKm-b*yKm,z=c*yKm,y=-x-z,rx=Math.round(x),ry=Math.round(y),rz=Math.round(z);const dx=Math.abs(rx-x),dy=Math.abs(ry-y),dz=Math.abs(rz-z);if(dx>dy&&dx>dz)rx=-ry-rz;else if(dy<=dz)rz=-rx-ry;return [rx,rz];}
  function hexQuantize(data,width,height,xKmAt,yKmAt,size=HEX_RADIUS_KM){
    let any=false;for(let i=0;i<data.length;i++)if(data[i]>0){any=true;break;}if(!any)return data;
    const keys=new Int32Array(data.length),best=new Map(),a=Math.sqrt(3)/3/size,b=1/3/size,c=2/3/size;
    for(let i=0;i<data.length;i++){
      const xk=xKmAt(i),yk=yKmAt(i),x=a*xk-b*yk,z=c*yk,y=-x-z;let rx=Math.round(x),ry=Math.round(y),rz=Math.round(z);
      const dx=Math.abs(rx-x),dy=Math.abs(ry-y),dz=Math.abs(rz-z);if(dx>dy&&dx>dz)rx=-ry-rz;else if(dy<=dz)rz=-rx-ry;
      const k=((rx+32768)&65535)*65536+((rz+32768)&65535)|0;keys[i]=k;const v=data[i];if(v>0){const o=best.get(k);if(o===undefined||v>o)best.set(k,v);}
    }
    const shade=new Map();
    for(let i=0;i<data.length;i++){const k=keys[i],v=best.get(k);if(v===undefined||v<.12){data[i]=0;continue;}
      let m=shade.get(k);if(m===undefined){m=.9+.16*hash2((k>>>16)-32768,(k&65535)-32768);shade.set(k,m);}data[i]=Math.min(1,v*m);}
    return data;
  }
  function stableAngle(source, index) {
    const value = `${source.name || ''}:${source.cat || ''}:${index}`;
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0) / 4294967295 * Math.PI;
  }

  // The shape every source is painted with: two close, asymmetrical lobes, so heat keeps
  // a geographic look without a bullseye. It is worked out once per lean (seven of them)
  // and read from a table; computing three exponentials for every cell of every source
  // took one to two seconds per pan on a phone.
  const KERNEL_REACH=2.75,KERNEL_SIZE=111,KERNELS=[];
  function kernelFor(lean){
    let table=KERNELS[lean];if(table)return table;
    table=KERNELS[lean]=new Float32Array(KERNEL_SIZE*KERNEL_SIZE);const skew=(lean-3)*.045,step=2*KERNEL_REACH/(KERNEL_SIZE-1);
    for(let j=0;j<KERNEL_SIZE;j++)for(let i=0;i<KERNEL_SIZE;i++){
      const rx=i*step-KERNEL_REACH,ry=j*step-KERNEL_REACH,primary=rx*rx+ry*ry;if(primary>KERNEL_REACH*KERNEL_REACH)continue;
      const shoulderA=(rx-.48)**2/1.18+(ry+skew)**2/.82,shoulderB=(rx+.34)**2/.9+(ry-.3-skew)**2/1.12;
      table[j*KERNEL_SIZE+i]=.66*Math.exp(-primary*.72)+.2*Math.exp(-shoulderA*1.05)+.14*Math.exp(-shoulderB*1.2);
    }
    return table;
  }
  // Hundreds of mapped places share one block and one surge history: the strongest in
  // each ~400 m square speaks for it.
  function thinHistory(list){
    const best=new Map();for(const s of list){const k=Math.round(s.lat/.0036)+':'+Math.round(s.lon/.0046),old=best.get(k);if(!old||s.tags.historicalPrior>old.tags.historicalPrior)best.set(k,s);}
    return[...best.values()];
  }

  function createLayer(L) {
    if (!L || !L.Layer || typeof L.Layer.extend !== 'function') throw new Error('Leaflet must load before the Home Base heat layer.');
    const HeatLayer = L.Layer.extend({
      initialize() { this._areas = []; this._sources = []; this._when = new Date(); this._scoreSource = () => 0; this._frame = 0; },
      onAdd(map) {
        this._map = map;
        this._canvas = L.DomUtil.create('canvas', 'homebase-demand-canvas');
        this._canvas.setAttribute('aria-hidden', 'true');
        this._canvas.style.cssText = 'position:absolute;pointer-events:none;image-rendering:auto;opacity:1;visibility:visible;';
        map.getPane('heatPane').appendChild(this._canvas);
        map.on('moveend zoomend resize', this._schedule, this);
        this._schedule();
      },
      onRemove(map) {
        cancelAnimationFrame(this._frame);
        map.off('moveend zoomend resize', this._schedule, this);
        this._canvas.remove();
        this._canvas = null;
      },
      setData(areas, when, scoreSource, sources) {
        this._areas = Array.isArray(areas) ? areas : [];
        this._sources = Array.isArray(sources) ? sources : [];
        this._when = when || new Date();
        this._scoreSource = typeof scoreSource === 'function' ? scoreSource : () => 0;
        this._schedule();
        return this;
      },
      _schedule() {
        cancelAnimationFrame(this._frame);
        this._frame = requestAnimationFrame(() => this._draw());
      },
      _draw() {
        const map = this._map, canvas = this._canvas;
        if (!map || !canvas) return;
        const size = map.getSize(), dpr = Math.min(window.devicePixelRatio || 1, 2);
        const origin = map.containerPointToLayerPoint([0, 0]);
        L.DomUtil.setPosition(canvas, origin);
        canvas.style.width = `${size.x}px`;
        canvas.style.height = `${size.y}px`;
        canvas.width = Math.max(1, Math.round(size.x * dpr));
        canvas.height = Math.max(1, Math.round(size.y * dpr));
        const output = canvas.getContext('2d', { alpha: true });
        output.setTransform(dpr, 0, 0, dpr, 0, 0);
        output.clearRect(0, 0, size.x, size.y);
        // Geographic boundaries are optional: other markets use real point sources.
        if (!this._areas.length && !this._sources.length) return;

        // Render a finer geographic field at neighborhood zooms so adjacent
        // demand surfaces melt together instead of reading as chunky tiles.
        // Coarser cells when zoomed in: the heat is blurred over ~1/4 km anyway, and a
        // 1-pixel grid at street zoom took 1-2 s per zoom step (several on a phone).
        const zoomNow=map.getZoom(),sample = zoomNow < 9 ? 2.25 : zoomNow < 11 ? 1.6 : zoomNow < 12 ? 2 : zoomNow < 13 ? 2.5 : 3;
        const seen = new Set(), sources = [];
        [...this._sources, ...this._areas.flatMap(area => area.sources || [])].forEach(source => {
          const key = `${Number(source.lat).toFixed(5)}:${Number(source.lon).toFixed(5)}:${source.name || ''}`;
          if (!seen.has(key)) { seen.add(key); sources.push(source); }
        });
        // Keep the metro-wide view as a continuous source field. Once the
        // driver zooms into Baltimore neighborhoods, restore the local
        // neighborhood demand surface from the sources assigned to each
        // geographic boundary, then layer source-level detail over it.
        const zoom = map.getZoom();
        const hasNeighborhoods = this._areas.some(area =>
          area.areaType === 'neighborhood' && area.feature && area.feature.geometry && (area.sources || []).length
        );
        if (zoom >= 9 && hasNeighborhoods) {
          // Keep each signal fixed to its real coordinate, but composite all
          // neighborhood contributions in one continuous field. This gives
          // the Uber-like layered transitions without circles, hard polygon
          // seams, or heat that drifts as the map is panned or zoomed.
          this._drawSources(output, map, sources, size, sample);
        } else {
          this._drawSources(output, map, sources, size, sample);
        }
      },
      _drawAreaSurface(output, map, areas, size, sample) {
        const active = (areas || []).filter(area =>
          area.areaType === 'neighborhood' &&
          area.feature && area.feature.geometry && (area.sources || []).length
        );
        if (!active.length) return false;

        // Paint local demand into small map-anchored cells, clipped to each
        // actual neighborhood boundary. Every cell scores only nearby sources,
        // so one busy venue cannot turn its entire neighborhood purple.
        const zoom = map.getZoom();
        const cell = clamp(Math.round(40 - zoom * 2), 9, 16);
        const prepared = active.map(area => {
          const sources = (area.sources || []).map((source, index) => {
            const strength = sourceStrength(source, this._when, this._scoreSource);
            const evidence=currentEvidence(source,this._when);
          if ((!strength&&evidence!=='current') || !Number.isFinite(source.lat) || !Number.isFinite(source.lon)) return null;
            const center = map.latLngToContainerPoint([source.lat, source.lon]);
            const km = sourceFootprintKm(source);
            const north = map.latLngToContainerPoint([source.lat + km / 111.32, source.lon]);
            const east = map.latLngToContainerPoint([
              source.lat,
              source.lon + km / (111.32 * Math.max(.2, Math.cos(source.lat * Math.PI / 180)))
            ]);
            return {
              center, strength,
              rx: Math.max(3, Math.abs(east.x - center.x) * (.72 + (index % 3) * .08)),
              ry: Math.max(3, Math.abs(north.y - center.y) * (.72 + ((index + 1) % 3) * .08)),
              shade: sourceShade(strength),
              opacity: source.tags && (source.tags.providerSignal || source.tags.providerEvent || source.tags.liveEvent) ? .9 : .78
            };
          }).filter(Boolean);
          return { area, sources };
        }).filter(entry => entry.sources.length);

        const tracePolygon = rings => {
          rings.forEach(ring => {
            ring.forEach((coordinate, index) => {
              const point = map.latLngToContainerPoint([coordinate[1], coordinate[0]]);
              if (index) output.lineTo(point.x, point.y); else output.moveTo(point.x, point.y);
            });
            output.closePath();
          });
        };

        prepared.forEach(({ area, sources }) => {
          const geometry = area.feature.geometry;
          const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] :
            geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
          polygons.forEach(rings => {
            if (!rings || !rings.length) return;
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            rings[0].forEach(coordinate => {
              const point = map.latLngToContainerPoint([coordinate[1], coordinate[0]]);
              minX = Math.min(minX, point.x); minY = Math.min(minY, point.y);
              maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y);
            });
            minX = clamp(Math.floor(minX), 0, size.x); minY = clamp(Math.floor(minY), 0, size.y);
            maxX = clamp(Math.ceil(maxX), 0, size.x); maxY = clamp(Math.ceil(maxY), 0, size.y);
            if (maxX <= minX || maxY <= minY) return;

            output.save();
            output.beginPath();
            tracePolygon(rings);
            output.clip('evenodd');
            const geographicAnchor = map.latLngToContainerPoint([0, 0]);
            const gridLeft = anchoredGridOrigin(minX, geographicAnchor.x, cell);
            const gridTop = anchoredGridOrigin(minY, geographicAnchor.y, cell);
            for (let y = gridTop; y < maxY; y += cell) for (let x = gridLeft; x < maxX; x += cell) {
              const px = x + cell / 2, py = y + cell / 2;
              let amount = 0, weightedShade = 0;
              sources.forEach(source => {
                const dx = (px - source.center.x) / source.rx;
                const dy = (py - source.center.y) / source.ry;
                const distance = dx * dx + dy * dy;
                if (distance > 8) return;
                const profile = Math.exp(-distance * 1.05);
                const contribution = source.strength * profile * source.opacity;
                amount += contribution;
                weightedShade += contribution * source.shade;
              });
              if (amount < .012) continue;
              const level = compositeLevel(amount, weightedShade);
              const rgb = colorAt(level);
              const alpha = compositeOpacity(amount);
              if (alpha < .018) continue;
              output.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
              output.fillRect(x, y, cell + .35, cell + .35);
            }
            output.restore();
          });
        });

        // Fine boundary lines keep neighborhood edges readable beneath labels.
        output.save();
        output.lineWidth = .75;
        output.strokeStyle = 'rgba(174,220,255,.24)';
        output.beginPath();
        prepared.forEach(({ area }) => {
          const geometry = area.feature.geometry;
          const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] :
            geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
          polygons.forEach(rings => tracePolygon(rings));
        });
        output.stroke();
        output.restore();
        return true;
      },
      _drawSources(output, map, sourceData, size, sample) {
        if (!Array.isArray(sourceData) || !sourceData.length) return;
        const zoomFactor = 1;
        const historyApi=globalThis.HomeBaseDemandHistory;
        const history=historyApi?sourceData.filter(s=>!(s.tags&&(s.tags.providerSignal||s.tags.providerEvent||s.tags.liveEvent))).map(s=>{const strength=historicalPriorForSource(s,this._when,historyApi);return strength>.012?{...s,eventStart:null,eventEnd:null,tags:{historicalPrior:strength}}:null;}).filter(Boolean):[];
        // Coordinate patterns render even where no mapped place sits under them.
        if(historyApi?.patternSources)history.push(...historyApi.patternSources(this._when).filter(s=>s.tags.historicalPrior>.012));
        history.splice(0,history.length,...thinHistory(history));
        if(historyApi?.boostSources)history.push(...historyApi.boostSources(this._when));
        // The driver's own surge screenshots from the last hour (live layer).
        if(historyApi?.liveSources)history.push(...historyApi.liveSources(this._when));
        if(historyApi?.holidaySources)history.push(...historyApi.holidaySources(this._when));
        const sources = [...sourceData,...history].map((source, index) => {
          // Label/county anchors exist only to name areas. Neighborhood
          // coverage anchors remain fixed geographic sources at every zoom.
          if (source.tags && source.tags.areaCoverageAnchor) {
            if (source.heatAreaType !== 'neighborhood') return null;
          }
          const strength = sourceStrength(source, this._when, this._scoreSource);
          const evidence=currentEvidence(source,this._when);
          if ((!strength&&evidence!=='current') || !Number.isFinite(source.lat) || !Number.isFinite(source.lon)) return null;
          const center = map.latLngToContainerPoint([source.lat, source.lon]);
          const km = displayFootprintKm(source,evidence,this._when)*(evidence==='history'&&map.getZoom()<=10?1.35:1), north = map.latLngToContainerPoint([source.lat + km / 111.32, source.lon]);
          const radius = Math.max(1.25, Math.abs(center.y - north.y));
          const angle = stableAngle(source, index);
          let rx = radius * (.62 + (index % 5) * .055);
          let ry = radius * (.43 + ((index + 2) % 5) * .06);
          // Blend the organic point field with the footprint of the containing
          // neighborhood. This retains the useful neighborhood-block character
          // without restoring hard polygon edges or separate city/county maps.
          const bounds = source.heatAreaBounds;
          if (evidence!=='modeled'&&source.cat==='neighborhood'&&(source.heatAreaType === 'label' || source.heatAreaType === 'neighborhood') && Array.isArray(bounds) && bounds.length === 4) {
            const nw = map.latLngToContainerPoint([bounds[2], bounds[1]]);
            const se = map.latLngToContainerPoint([bounds[0], bounds[3]]);
            const areaRx = clamp(Math.abs(se.x - nw.x) * .28, radius * .55, radius * 2.35);
            const areaRy = clamp(Math.abs(se.y - nw.y) * .28, radius * .55, radius * 2.35);
            rx = rx * .58 + areaRx * .42;
            ry = ry * .58 + areaRy * .42;
          }
          return {
            center, strength, angle, rx, ry, influenceLimit:sourceInfluenceLimitKm(source,this._when)*radius/km, evidence:currentEvidence(source,this._when),
            blockShape: (source.heatAreaType === 'label' || source.heatAreaType === 'neighborhood') && Array.isArray(bounds),
            shade: sourceShade(strength),
            detailOpacity: evidence==='history' ? 1.06 : source.tags && (source.tags.confirmedBoost || source.tags.holidayEvent || source.tags.providerSignal || source.tags.providerEvent || source.tags.liveEvent) ? .76 :
              source.heatAreaType === 'label' ? .34 : source.heatAreaType === 'neighborhood' ? .78 : .68,
            lean: index % 7
          };
        }).filter(Boolean);
        if (!sources.length) return;

        // Paint from geographic source coordinates rather than clipping to a
        // neighborhood polygon. This keeps the local variation while allowing
        // adjacent neighborhoods to overlap and feather naturally at the edge.
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        sources.forEach(source => {
          const spread = Math.max(source.rx, source.ry) * 3.35;
          minX = Math.min(minX, source.center.x - spread); minY = Math.min(minY, source.center.y - spread);
          maxX = Math.max(maxX, source.center.x + spread); maxY = Math.max(maxY, source.center.y + spread);
        });
        if (maxX < 0 || maxY < 0 || minX > size.x || minY > size.y) return;
        minX = clamp(minX, 0, size.x); minY = clamp(minY, 0, size.y);
        maxX = clamp(maxX, 0, size.x); maxY = clamp(maxY, 0, size.y);
        const geographicAnchor = map.latLngToContainerPoint([0, 0]);
        const gridLeft = anchoredGridOrigin(minX, geographicAnchor.x, sample);
        const gridTop = anchoredGridOrigin(minY, geographicAnchor.y, sample);
        const gridWidth = Math.max(1, Math.ceil((maxX - gridLeft) / sample)), gridHeight = Math.max(1, Math.ceil((maxY - gridTop) / sample));
        const width = gridWidth * sample, height = gridHeight * sample;
        const field = new Float32Array(gridWidth * gridHeight);
        const shadeField = new Float32Array(gridWidth * gridHeight);
        const backgroundField=new Float32Array(field.length),backgroundShade=new Float32Array(field.length);
        const eventField=new Float32Array(field.length),surgeField=new Float32Array(field.length),historyField=new Float32Array(field.length),currentField=new Float32Array(field.length);

        // Free-form edges: warp each sample by geographic fractal noise and
        // vary density inside the field, like layered provider heat maps.
        const zoomScale=Math.pow(2,map.getZoom()),pixelOrigin=map.getPixelOrigin(),layerZero=map.containerPointToLayerPoint([0,0]);
        const worldX=px=>(layerZero.x+pixelOrigin.x+px)/zoomScale,worldY=py=>(layerZero.y+pixelOrigin.y+py)/zoomScale;
        const centerLat=map.getCenter().lat,pxPerKm=256*zoomScale/(40075*Math.max(.2,Math.cos(centerLat*Math.PI/180)));
        // One world pixel at zoom 0 is ~120 km here; noise features are ~1.3 km.
        const noiseFreq=95,warpPx=.35*pxPerKm;
        const warpX=new Float32Array(gridWidth*gridHeight),warpY=new Float32Array(warpX.length),texture=new Float32Array(warpX.length);
        for(let y=0;y<gridHeight;y++){const wy=worldY(gridTop+(y+.5)*sample)*noiseFreq;for(let x=0;x<gridWidth;x++){const wx=worldX(gridLeft+(x+.5)*sample)*noiseFreq,i=y*gridWidth+x;
          warpX[i]=(fractalNoise(wx*.4+31.7,wy*.4-12.4)-.5)*2*warpPx+(valueNoise(wx*1.4+5.5,wy*1.4+2.2)-.5)*.6*pxPerKm;warpY[i]=(fractalNoise(wx*.4-8.3,wy*.4+44.1)-.5)*2*warpPx+(valueNoise(wx*1.4-6.6,wy*1.4-1.9)-.5)*.6*pxPerKm;
          texture[i]=.86+.2*fractalNoise(wx*1.6+3.1,wy*1.6-7.7);}}
        sources.forEach(source => {
          const cos = Math.cos(source.angle), sin = Math.sin(source.angle);
          // Tight box around the turned ellipse, with room for the free-form edge warp.
          const reachX = KERNEL_REACH * Math.hypot(source.rx * cos, source.ry * sin) + warpPx, reachY = KERNEL_REACH * Math.hypot(source.rx * sin, source.ry * cos) + warpPx;
          const left = Math.max(0, Math.floor((source.center.x - reachX - gridLeft) / sample));
          const right = Math.min(gridWidth - 1, Math.ceil((source.center.x + reachX - gridLeft) / sample));
          const top = Math.max(0, Math.floor((source.center.y - reachY - gridTop) / sample));
          const bottom = Math.min(gridHeight - 1, Math.ceil((source.center.y + reachY - gridTop) / sample));
          if (left > right || top > bottom) return;
          const kernel = kernelFor(source.lean), scale = (KERNEL_SIZE - 1) / (2 * KERNEL_REACH), middle = (KERNEL_SIZE - 1) / 2 + .5;
          const ax = cos / source.rx * scale, ay = sin / source.rx * scale, bx = -sin / source.ry * scale, by = cos / source.ry * scale;
          // Evidence flags are fixed per source; testing them per cell (with a new array
          // each time) made every zoom step stall on phones.
          const ev=source.evidence,isCurrent=ev==='event'||ev==='current'||ev==='surge'||ev==='activity',isHistory=ev==='history',isEventish=ev==='event'||ev==='activity',isSurge=ev==='surge',isModeled=ev==='modeled';
          const limit2=source.influenceLimit*source.influenceLimit,strengthOpacity=source.strength*source.detailOpacity,shade=source.shade;
          for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
            const cell = y * gridWidth + x;
            const px = gridLeft + (x + .5) * sample + warpX[cell], py = gridTop + (y + .5) * sample + warpY[cell];
            const dx = px - source.center.x, dy = py - source.center.y;
            if(dx*dx+dy*dy>limit2)continue;
            const column = dx * ax + dy * ay + middle, line = dx * bx + dy * by + middle;
            if (column < 0 || line < 0 || column >= KERNEL_SIZE || line >= KERNEL_SIZE) continue;
            const profile = kernel[(line | 0) * KERNEL_SIZE + (column | 0)];
            if (profile > 0) {
              const contribution = strengthOpacity * profile * texture[cell];
              const offset = cell;
              if(isCurrent&&profile>currentField[offset])currentField[offset]=profile;
              if(isHistory){if(contribution>historyField[offset])historyField[offset]=contribution;continue;}
              if(isEventish&&profile*shade>eventField[offset])eventField[offset]=profile*shade;
              if(isSurge&&profile*shade>surgeField[offset])surgeField[offset]=profile*shade;
              if(isModeled){
                if(contribution>backgroundField[offset]){backgroundField[offset]=contribution;backgroundShade[offset]=contribution*shade;}
                continue;
              }
              field[offset] += contribution;
              // Color belongs to each locally measured source, while distance
              // controls opacity. A red source therefore feathers to clear
              // instead of manufacturing automatic yellow and green rings.
              // Independent lower-demand sources can still create green or
              // yellow areas beside, inside, or away from a red area.
              shadeField[offset] += contribution * shade;
            }
          }
        });

        // Melt overlapping sources into one layered surface with no seams.
        const blurCells=clamp(Math.round(.28*pxPerKm/sample),1,8);
        [field,shadeField,backgroundField,backgroundShade,historyField,eventField,surgeField].forEach(data=>{boxBlur(data,gridWidth,gridHeight,blurCells);boxBlur(data,gridWidth,gridHeight,blurCells);});
        // Uber draws surge (purple) as hexagon cells from neighborhood zoom in, with
        // slightly darker and lighter cells, while ordinary demand stays a soft blur.
        if(map.getZoom()>=11){const kmPer0=40075*Math.max(.2,Math.cos(centerLat*Math.PI/180))/256;hexQuantize(surgeField,gridWidth,gridHeight,i=>worldX(gridLeft+((i%gridWidth)+.5)*sample)*kmPer0,i=>worldY(gridTop+(Math.floor(i/gridWidth)+.5)*sample)*kmPer0,HEX_RADIUS_KM);}
        const paint = document.createElement('canvas');
        paint.width = gridWidth; paint.height = gridHeight;
        const context = paint.getContext('2d'), image = context.createImageData(gridWidth, gridHeight), pixels = image.data;
        for (let i = 0; i < field.length; i++) {
          const composed=composeFields(field[i],shadeField[i],backgroundField[i],backgroundShade[i],{event:eventField[i],surge:surgeField[i],current:currentField[i]},historyField[i]);
          if(!composed.opacity)continue;
          const rgb=colorAt(composed.level),offset=i*4;
          pixels[offset] = rgb[0]; pixels[offset + 1] = rgb[1]; pixels[offset + 2] = rgb[2];
          pixels[offset + 3] = Math.round(255 * displayOpacity(composed.opacity) * zoomFactor);
        }
        context.putImageData(image, 0, 0);
        output.save();
        output.imageSmoothingEnabled = true;
        output.imageSmoothingQuality = 'high';
        output.drawImage(paint, gridLeft, gridTop, width, height);
        output.restore();
      }
    });
    return new HeatLayer();
  }

  return { hexCell, hexQuantize, HEX_RADIUS_KM, scheduledWindow, letOutProfile, letOutStrength, displayFootprintKm, fractalNoise, boxBlur, historicalPriorForSource, composeFields, composePixel, currentEvidence, evidenceLevel, evidenceOpacity, colorAt, setPalette, getCustomColors, setCustomColors, getPalette: () => activePalette, paletteNames: Object.keys(PALETTES), sourceStrength, areaIntensity, sourceShade, compositeLevel, compositeOpacity, sourceRadiusKm, sourceFootprintKm, sourceInfluenceLimitKm, anchoredGridOrigin, createLayer };
});
