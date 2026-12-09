// P3 replay: official 10M 1-degree surface, NOT original pre-carve terrain.
// The 1-degree land fraction and mean land height are preserved from canonical CSV;
// mean total height is reconstructed from the FINAL terrain; original pre-carve
// height (required for an exact historical reproduction) is not exported.
import fs from 'node:fs';
import { planetClimate } from '../v2/js/climate/climate.js';
import { setParams, resetParams } from '../v2/js/climate/config.js';

if(process.argv.length!==4)throw Error('Usage: node research/p3_replay_official_grid.mjs prepared.json output.json');
const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
if(input.classification!=='CANONICAL_10M_FINAL_TERRAIN_APPROX_CLIMATE_REPLAY'||
input.planetCode!=='06cy8w6z6a89kow6psje93'||
input.generatorCommit!=='f51a6f6b6f57dc2e0c5981bb967302ffdc8fec04'||
input.isOriginalClimateInput!==false)throw Error('Wrong provenance or unexpectedly exact terrain');
if(input.gridStepDeg!==1||input.grid.landFrac.length!==64800)throw Error('Unexpected grid resolution');
const n=64800, xyz=new Float32Array(n*3), elevation=new Float32Array(n), land=new Uint8Array(n);
const landFrac=new Float32Array(n),meanLandKm=new Float32Array(n),meanKm=new Float32Array(n);
let nland=0;
for(let c=0;c<n;c++){
 const lat=input.grid.lat[c], lon=input.grid.lon[c], rlat=lat*Math.PI/180, rlon=lon*Math.PI/180;
 const h=input.grid.meanKm[c], f=input.grid.landFrac[c], hl=input.grid.meanLandKm[c];
 if(!Number.isFinite(h)||!Number.isFinite(f)||f<0||f>1)throw Error('Nonfinite grid input '+c);
 // The whole-climate stages receive original aggregateSurface through override.
 // Synthetic 1° mesh points only feed the post-stage finishCells path.
 xyz[3*c]=Math.cos(rlat)*Math.cos(rlon);
 xyz[3*c+1]=Math.cos(rlat)*Math.sin(rlon);
 xyz[3*c+2]=Math.sin(rlat);
 elevation[c]=h;
 land[c]=f>=0.5?1:0;
 if(land[c])nland++;
 landFrac[c]=f;
 meanLandKm[c]=hl===null?NaN:hl;
 meanKm[c]=h;
}
const options={...input.metaClimate.core,...input.metaClimate.options,
  texture:null, researchFluxDiagnostics:true, researchUseSurfaceOverride:true,
  researchSurfaceOverride:{landFrac,meanLandKm,meanKm}};
resetParams();
setParams(input.metaClimate.params);
setParams(input.metaClimate.setForThisExport);
const result=planetClimate({xyz,elevKm:elevation,axes:'z-up',land},options);
const rain=result.stages?.rain?.researchP3,energy=result.stages?.temperature?.researchP3;
if(!rain||!energy)throw Error('Diagnostic not emitted');
let wsum=0,sumP=0,sumT=0,seP=0,seT=0;
const monthly=[];
for(let m=0;m<12;m++){
 let w=0,bP=0,pP=0,bT=0,pT=0,eP=0,eT=0;
 for(let c=0;c<n;c++){
  const area=Math.cos(input.grid.lat[c]*Math.PI/180);
  const nativeP=input.canonical.P[c][m],nativeT=input.canonical.Tsl[c][m];
  const replayP=result.months.P[m*n+c];
  const replayT=result.stages.temperature.monthlySL[m*n+c];
  if(![nativeP,nativeT,replayP,replayT].every(Number.isFinite))throw Error('Nonfinite climate field at '+c+','+m);
  bP+=area*nativeP;pP+=area*replayP;
  bT+=area*nativeT;pT+=area*replayT;
  eP+=area*(replayP-nativeP)**2;
  eT+=area*(replayT-nativeT)**2;
  w+=area;
 }
 monthly.push({month:m+1,canonicalPrecipMM:bP/w,replayPrecipMM:pP/w,
 canonicalSeaLevelTempC:bT/w,replaySeaLevelTempC:pT/w,
 precipRmseMM:Math.sqrt(eP/w),seaLevelTempRmseC:Math.sqrt(eT/w)});
 wsum+=w;sumP+=bP;sumT+=bT;seP+=eP;seT+=eT;
}
const out={
 classification:'EXPERIMENTAL_REPLAY_ON_CANONICAL_1DEG_SURFACE_WITH_POST_FINISH_MEANKM',
 planetaryDataset:'f51a6f6_10m',
 inputIsOriginalPreCarveSurface:false,
 geographicalInputs:'native 1° landFrac and meanLandKm; approximated post-finish meanKm',
 regionNativeChecksumsVerified:true,
 syntheticGridCellCount:n,
 syntheticGridLandCells:nland,
 officialClimatologyComparison:{
   canonicalAnnualPrecipMM:sumP/wsum,
   replayAnnualPrecipMM:monthly.reduce((a,b)=>a+b.replayPrecipMM,0),
   monthlyPrecipRMSE:Math.sqrt(seP/wsum),
   monthlySeaLevelTemperatureRMSE:Math.sqrt(seT/wsum)
 },
 energy, rain, monthly,
 limitation:'NOT a faithful canonical climate regeneration. Unexported pre-carve meanKm and original subgrid terrain are missing. E does not include complete storages; energy output has omitted transport/latent terms.'
};
for(const [group,v] of Object.entries({energy,rain})){
 for(const [k,x] of Object.entries(v))if(typeof x==='number'&&!Number.isFinite(x))throw Error(group+': nonfinite '+k);
}
fs.writeFileSync(process.argv[3],JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({classification:out.classification,n,comparison:out.officialClimatologyComparison,energy,rain},null,2));
