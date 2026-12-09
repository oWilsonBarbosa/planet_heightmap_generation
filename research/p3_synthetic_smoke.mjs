// Experimental P3 smoke test: constructed planet, NOT the canonical 10M geography.
// Run under Node 22 from the pinned generator's research branch.
import { LatLonGrid } from '../v2/js/climate/grid.js';
import { planetClimate } from '../v2/js/climate/climate.js';

const stepDeg=4, grid=new LatLonGrid(stepDeg);
const N=grid.size, xyz=new Float32Array(3*N), elevKm=new Float32Array(N);
const rad=Math.PI/180;
let landCount=0;
for(let j=0;j<grid.h;j++) for(let i=0;i<grid.w;i++){
  const c=j*grid.w+i;
  const la=grid.lat[j]*rad, lo=grid.lon[i]*rad, ca=Math.cos(la);
  xyz[c*3]=ca*Math.cos(lo);xyz[c*3+1]=ca*Math.sin(lo);xyz[c*3+2]=Math.sin(la);
  // Deterministic, irregular pseudo-continents: purely diagnostic geography.
  const mask=Math.sin(2*lo+.3*Math.sin(la*3))*Math.cos(la*1.7)+.23*Math.sin(lo*5+la*4);
  const land=mask>.55;
  elevKm[c]=land?0.1+1.0*Math.max(0,Math.sin(lo*3+la*4)):-3.8;
  if(land)landCount++;
}
const result=planetClimate({xyz,elevKm,axes:'z-up'},{
  gridStepDeg:stepDeg, anchors:6, researchFluxDiagnostics:true, texture:null,
  rainAfterClouds:false,
});
const rain=result.stages?.rain?.researchP3;
const energy=result.stages?.temperature?.researchP3;
if(!rain||!energy)throw Error('P3 probes not present');
const finiteAll=(obj)=>Object.entries(obj).filter(([,v])=>typeof v==='number').every(([,v])=>Number.isFinite(v));
if(!finiteAll(rain)||!finiteAll(energy))throw Error('Non-finite diagnostic');
if(!(rain.PsolverMmPerYear>0 && rain.EsolverMmPerYear>0 && energy.absorbedSolar_Wm2>0 && energy.topSolar_Wm2>0))throw Error('Non-positive diagnostics');
if(Math.abs(energy.topSolar_Wm2-340.25)>35)throw Error('Top of atmosphere global insolation unexpectedly far from S0/4');
if(Math.abs(energy.SWminusOLR_Wm2)>150)throw Error('Large diagnostic mismatch: inspect solver and omitted fluxes');
const data={
  classification:'SYNTHETIC_4DEG_SMOKE_NOT_OROGEN_CANON',
  sourceCodeCommit:'f51a6f6b6f57dc2e0c5981bb967302ffdc8fec04 + research opt-in probes',
  cells:N,landCells:landCount,
  climateGridDeg:stepDeg, anchors:6,
  rain,energy,
  conclusion:'Instrumented diagnostic values calculated; full closed budgets not established.'
};
console.log(JSON.stringify(data,null,2));
