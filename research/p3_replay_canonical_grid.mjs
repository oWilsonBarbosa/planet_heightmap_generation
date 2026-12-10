/**
 * Orogen 10M P3 — experimental CLIMATE GRID replay (not an exact reconstruction).
 * Usage:
 *  node research/p3_replay_canonical_grid.mjs PATH_TO_P3_PREPARED_GRID.json
 *
 * The input is prepared from the official 10M climate grid and region chunks.
 * The true pre-carve meanKm is absent from export and must not be invented:
 * the prep supplies post-finish meanKm (not identical to original).
 *
 * An opt-in research surface override feeds the measured land fraction and
 * mean land elevation into the same original 1-degree climate stages.
 * We never write back to the source export or the generator reference commit.
 */
import fs from 'node:fs';
import { LatLonGrid } from '../v2/js/climate/grid.js';
import { planetClimate } from '../v2/js/climate/climate.js';
import { setParams, resetParams } from '../v2/js/climate/config.js';

const inputPath=process.argv[2];
if(!inputPath)throw Error('usage: node research/p3_replay_canonical_grid.mjs prepared.json');
const data=JSON.parse(fs.readFileSync(inputPath,'utf8'));
if(data.classification!=='CANONICAL_10M_FINAL_TERRAIN_APPROX_CLIMATE_REPLAY'
  ||data.planetCode!=='06cy8w6z6a89kow6psje93'
  ||data.generatorCommit!=='f51a6f6b6f57dc2e0c5981bb967302ffdc8fec04'){
  throw Error('Wrong or unidentified dataset');
}
const g=new LatLonGrid(1),G=g.size;
const vec=(a,fill=NaN)=>{
  if(!Array.isArray(a)||a.length!==G)throw Error('Invalid grid input');
  return Float32Array.from(a,x=>x===null?fill:x);
};
const surface={
  landFrac:vec(data.grid.landFrac,0),
  meanLandKm:vec(data.grid.meanLandKm),
  meanKm:vec(data.grid.meanKm),
};
const input={xyz:new Float32Array(3*G),elevKm:new Float32Array(G),land:new Uint8Array(G),axes:'z-up'};
for(let j=0;j<g.h;j++)for(let i=0;i<g.w;i++){
  const c=j*g.w+i, phi=g.lat[j]*Math.PI/180,theta=g.lon[i]*Math.PI/180;
  const cos=Math.cos(phi);
  input.xyz[3*c]=cos*Math.cos(theta);
  input.xyz[3*c+1]=cos*Math.sin(theta);
  input.xyz[3*c+2]=Math.sin(phi);
  // Dummy center-point elevation is only used in terrain-cell postprocessing;
  // diagnostic fluxes work on the *surface override*.
  const land=surface.landFrac[c]>.5;
  input.land[c]=land?1:0;
  input.elevKm[c]=land?Math.max(.001,surface.meanLandKm[c]||0):Math.min(-.001,surface.meanKm[c]);
}
resetParams();
setParams(data.metaClimate.params);
const exact=data.metaClimate.core;
const options={
  ...exact,
  researchFluxDiagnostics:true,
  researchUseSurfaceOverride:true,
  researchSurfaceOverride:surface,
  ...data.metaClimate.options,
  seed:data.metaClimate.core.seed,
};
const output=planetClimate(input,options);
const diagnostics=output.stages;
if(!diagnostics?.rain?.researchP3||!diagnostics?.temperature?.researchP3)
  throw Error('Experimental probes missing');
const rowWeight=j=>Math.cos(g.lat[j]*Math.PI/180);
const idx=(c,m)=>m*G+c;
const compare=(key,canonical)=>{
  let ww=0,bias=0,sq=0,a=0,b=0,min=Infinity,max=-Infinity;
  const model=output.months[key];
  const lapse=exact.lapseRateCPerKm;
  for(let j=0;j<g.h;j++){
    const w=rowWeight(j);
    for(let i=0;i<g.w;i++){
      const c=j*g.w+i;
      for(let m=0;m<12;m++){
        const raw=model[idx(c,m)];
        const x=key==='T' ? raw+lapse*Math.max(0,Number.isFinite(surface.meanLandKm[c])?surface.meanLandKm[c]:0) : raw;
        const target=canonical[c][m];
        if(!Number.isFinite(x)||!Number.isFinite(target))throw Error('NaN comparison at '+c+','+m);
        const dif=x-target;
        ww+=w;bias+=w*dif;sq+=w*dif*dif;a+=w*x;b+=w*target;
        min=Math.min(min,dif);max=Math.max(max,dif);
      }
    }
  }
  return{bias:bias/ww,rmse:Math.sqrt(sq/ww),minDifference:min,maxDifference:max,modelMean:a/ww,referenceMean:b/ww};
};
const t=compare('T',data.canonical.Tsl),p=compare('P',data.canonical.P);

/**
 * P3-B spatial diagnostics. All comparisons are 1-degree/12-month climatologies,
 * not independent observations. Masks are treated as context, never causation.
 */
function spatialDiagnostics() {
  const topN=40, topT=[], topP=[], topMask=[], strata=new Map();
  let globalW=0, maskDeltaW=0, maskDeltaAreaW=0, landAreaW=0, areaW=0;
  const finalLand=data.grid.finalLandFrac, empty=data.grid.emptyCenter;
  if(!Array.isArray(finalLand)||finalLand.length!==G||!Array.isArray(empty)||empty.length!==G) {
    throw Error('P3-B needs finalLandFrac and emptyCenter from prepared grid');
  }
  const binLabel=(c,delta,emptyCenter)=>{
    const lf=surface.landFrac[c],alt=surface.meanLandKm[c];
    const geo=lf>=.95?'land':lf<=.05?'ocean':'coast';
    const elev=lf>.05?(alt>=2?'highland_2kmplus':alt>=.5?'elevated_0p5to2km':'lowland'):'sea';
    const diff=delta>=.25?'mask_25plus':delta>=.05?'mask_05to25':'mask_lt05';
    return {geo,elev,diff,empty:emptyCenter?'missing_center':'sampled_center'};
  };
  const acc=(key,w,dt,dp)=>{
    let a=strata.get(key);
    if(!a){a={weightedArea:0,temperatureSSE:0,temperatureBias:0,precipSSE:0,precipBias:0,temperatureExtreme:0,precipExtreme:0,nCellMonths:0};strata.set(key,a);}
    a.weightedArea+=w; a.temperatureSSE+=w*dt*dt;a.temperatureBias+=w*dt;
    a.precipSSE+=w*dp*dp;a.precipBias+=w*dp;
    a.temperatureExtreme=Math.max(a.temperatureExtreme,Math.abs(dt));
    a.precipExtreme=Math.max(a.precipExtreme,Math.abs(dp));
    a.nCellMonths++;
  };
  const keepTop=(arr,h,field)=>{
    if(arr.length<topN){arr.push(h);return;}
    let minIdx=0;
    for(let k=1;k<arr.length;k++)if(arr[k][field]<arr[minIdx][field])minIdx=k;
    if(h[field]>arr[minIdx][field])arr[minIdx]=h;
  };
  const modelT=output.months.T,modelP=output.months.P,lapse=exact.lapseRateCPerKm;
  for(let j=0;j<g.h;j++){
    const w=rowWeight(j);
    for(let i=0;i<g.w;i++){
      const c=j*g.w+i,delta=Math.abs(surface.landFrac[c]-finalLand[c]),bins=binLabel(c,delta,empty[c]);
      globalW+=w; maskDeltaW+=w*delta;landAreaW+=w*surface.landFrac[c];areaW+=w;
      if(delta>=.25)maskDeltaAreaW+=w;
      for(let m=0;m<12;m++){
        const mt=modelT[idx(c,m)]+lapse*Math.max(0,Number.isFinite(surface.meanLandKm[c])?surface.meanLandKm[c]:0);
        const mp=modelP[idx(c,m)];
        const dt=mt-data.canonical.Tsl[c][m],dp=mp-data.canonical.P[c][m];
        if(!Number.isFinite(dt)||!Number.isFinite(dp))throw Error('Nonfinite comparison: '+c+'/'+m);
        const weighted=w/12;
        acc('global',weighted,dt,dp);
        for(const [kind,label] of Object.entries(bins))acc(kind+':'+label,weighted,dt,dp);
        if(Math.abs(dt)>1||Math.abs(dp)>100||delta>=.25){
          const hot={cell:c,month:m+1,lat:g.lat[j],lon:g.lon[i],deltaMask:delta,
            originalLandFrac:surface.landFrac[c],finalLandFrac:finalLand[c],
            meanLandKm:Number.isFinite(surface.meanLandKm[c])?surface.meanLandKm[c]:null,
            meanKmPostFinish:surface.meanKm[c],missingCenter:!!empty[c],
            dT_C:dt,dP_mm:dp,absT:Math.abs(dt),absP:Math.abs(dp)};
          keepTop(topT,hot,'absT');
          keepTop(topP,hot,'absP');
          if(delta>=.25)keepTop(topMask,hot,'deltaMask');
        }
      }
    }
  }
  const stats=(v)=>({
    weightedArea:v.weightedArea,cellMonths:v.nCellMonths,
    tempBiasC:v.temperatureBias/v.weightedArea,tempRmseC:Math.sqrt(v.temperatureSSE/v.weightedArea),
    precipBiasMmMonth:v.precipBias/v.weightedArea,precipRmseMmMonth:Math.sqrt(v.precipSSE/v.weightedArea),
    tempExtremeC:v.temperatureExtreme,precipExtremeMmMonth:v.precipExtreme,
  });
  const rank=(items,metric)=>items.slice().sort((a,b)=>Math.abs(b[metric])-Math.abs(a[metric])).slice(0,topN).map(h=>{
    const {absT,absP,...record}=h;return record;
  });
  const records=Object.fromEntries([...strata.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,stats(v)]));
  return {
    classification:'EXPLORATORY_SPATIAL_DIAGNOSTICS_NOT_CAUSAL',
    weightedMeanAbsoluteLandMaskDifference:maskDeltaW/globalW,
    weightedFractionGridMaskDifference25Plus:maskDeltaAreaW/globalW,
    referenceLandFractionAreaWeighted:landAreaW/areaW,
    strata:records,
    worstAbsoluteTemperature:rank(topT,'absT'),
    worstAbsolutePrecipitation:rank(topP,'absP'),
    worstMaskDifference:rank(topMask,'deltaMask'),
    warning:'Mask deltas compare native climate-stage landFrac with reconstructed post-finish region fraction. Outliers in precipitation may be affected by model nonlinearity, terrain stage, and spatial sampling; no causality is established.',
  };
}

const result={
  classification:'CANON_10M_1DEG_REPLAY_APPROX_NOT_ORIGINAL_GENERATOR',
  sourceId:data.planetCode,
  generatorCommit:data.generatorCommit,
  preparation:data.preprocessing,
  provenance:{
    nativeSurfaceFields:['landFrac','meanLandKm'],
    approximatedSurfaceFields:['meanKm (from post-finish regions)'],
    parameters:'meta.climate.params and setForThisExport',
    inputGrid:'64,800 centers, synthetic terrain-cell postprocessing only',
    canonicalUnchanged:true,
  },
  rain:diagnostics.rain.researchP3,
  energy:diagnostics.temperature.researchP3,
  spatial:spatialDiagnostics(),
  differencesFromNativeMonthly:{
    temperatureSeaLevelCorrected_vs_CanonicalTsl:t,
    precipitation_vs_CanonicalP:p,
  },
  warning:'Fluxes refer to a replay with approximated pre-carve meanKm, not the exact 10M pre-carve climate. Original meanKm was not exported. P-E and SW-OLR residuals are not globally closed water/energy budgets.',
};
for(const grp of [result.rain,result.energy,result.differencesFromNativeMonthly.temperatureSeaLevelCorrected_vs_CanonicalTsl,result.differencesFromNativeMonthly.precipitation_vs_CanonicalP]){
  for(const [k,v] of Object.entries(grp))if(typeof v==='number'&&!Number.isFinite(v))throw Error('Invalid '+k);
}
process.stdout.write(JSON.stringify(result,null,2)+'\n');
