/**
 * P3: approximate physical-surface 1-degree replay of Orogen's native 10M grid.
 *
 * Input JSON created by 0r063N/tools/research/p3_prepare_canonical_grid.py.
 * Native landFrac & meanLandKm are exact exported fields; meanKm is rebuilt
 * from post-finish 10M regions rather than the non-exported pre-carve field.
 * Therefore this is NOT a bitwise canonical climate replay.
 *
 * Usage:
 *   node research/p3_canonical_grid_replay.mjs /path/grid.json /path/out.json
 */
import fs from 'node:fs';
import { planetClimate } from '../v2/js/climate/climate.js';
import { setParams, resetParams } from '../v2/js/climate/config.js';

const inputPath = process.argv[2], outputPath = process.argv[3];
if (!inputPath || !outputPath) throw new Error('Usage: node research/p3_canonical_grid_replay.mjs input.json output.json');
const input = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const WORLD = '06cy8w6z6a89kow6psje93';
const COMMIT = 'f51a6f6b6f57dc2e0c5981bb967302ffdc8fec04';
if (input.planetCode !== WORLD || input.generatorCommit !== COMMIT
    || input.classification !== 'CANONICAL_10M_FINAL_TERRAIN_APPROX_CLIMATE_REPLAY'
    || input.isOriginalClimateInput !== false || input.gridStepDeg !== 1)
    throw new Error('Source provenance mismatch or invalid replay classification');
const w=360,h=180,G=w*h;
for (const key of ['landFrac','meanLandKm','meanKm','lat','lon']) {
    if (!Array.isArray(input.grid[key]) || input.grid[key].length!==G)
        throw new Error('Missing/invalid 1 degree field '+key);
}
for (const key of ['P','Tsl']) if (!Array.isArray(input.canonical[key]) || input.canonical[key].length!==G)
    throw new Error('Missing native monthly field '+key);
resetParams();
setParams({...input.metaClimate.params, ...input.metaClimate.setForThisExport});
const cf=input.metaClimate.core;
if (cf.gridStepDeg!==1 || cf.anchors!==6) throw Error('Unexpected native climate configuration');
const lat=input.grid.lat,lon=input.grid.lon;
const xyz=new Float32Array(3*G), elevKm=new Float32Array(G), land=new Uint8Array(G);
const landFrac=Float32Array.from(input.grid.landFrac);
const meanLandKm=Float32Array.from(input.grid.meanLandKm,v=>v===null?NaN:v);
const meanKm=Float32Array.from(input.grid.meanKm);
const RAD=Math.PI/180;
for(let c=0;c<G;c++){
    const la=lat[c]*RAD, lo=lon[c]*RAD, ca=Math.cos(la);
    xyz[3*c]=ca*Math.cos(lo);xyz[3*c+1]=ca*Math.sin(lo);xyz[3*c+2]=Math.sin(la);
    // Representative sampling only; the internal surface is always native
    // exported land fraction, not this thresholded point.
    land[c]=landFrac[c] >= 0.5 ? 1 : 0;
    elevKm[c]=land[c] ? Math.max(0.01,Number.isFinite(meanLandKm[c])?meanLandKm[c]:0.01)
                      : Math.min(-0.01,meanKm[c]);
    if (!Number.isFinite(meanKm[c])) throw Error('Nonfinite meanKm '+c);
    if (!(landFrac[c]>=0 && landFrac[c]<=1))throw Error('Invalid native land fraction '+c);
}
const opt={...cf, ...input.metaClimate.options, researchUseSurfaceOverride:true,
    researchSurfaceOverride:{landFrac, meanLandKm, meanKm},researchFluxDiagnostics:true};
const started=Date.now();
const res=planetClimate({xyz,elevKm,land,axes:'z-up'},opt);
const t=res.stages?.temperature?.researchP3;
const r=res.stages?.rain?.researchP3;
if(!t||!r)throw Error('Experimental P3 probes missing');
function compareMonthly(name, ours, expected){
    if(ours.length!==12*G)throw Error('Wrong monthly output for '+name);
    let sw=0,bias=0,mae=0,rmse=0, meanModel=0,meanNative=0;
    for(let c=0;c<G;c++){
        const wt=Math.cos(lat[c]*RAD);
        for(let m=0;m<12;m++){
            const v=ours[m*G+c], n=expected[c][m];
            if(!Number.isFinite(v)||!Number.isFinite(n))throw Error('Nonfinite value in '+name+' cell '+c+' month '+m);
            const d=v-n;
            sw+=wt;bias+=wt*d;mae+=wt*Math.abs(d);rmse+=wt*d*d;
            meanModel+=wt*v;meanNative+=wt*n;
        }
    }
    return {weightedBiasPerMonth:bias/sw,weightedMAEPerMonth:mae/sw,
        weightedRMSEPerMonth:Math.sqrt(rmse/sw),
        weightedMeanReplayPerMonth:meanModel/sw,weightedMeanNativePerMonth:meanNative/sw,
        note:name==='P'?'mm per modeled month; annual amount is twelve times mean':'degrees Celsius'};
}
const comparison={
    P:compareMonthly('P',res.months.P,input.canonical.P),
    Tsl:compareMonthly('Tsl',res.stages.temperature.monthlySL,input.canonical.Tsl),
};
const out={
    classification:'P3_APPROXIMATE_CANONICAL_GRID_REPLAY_NOT_NATIVE_PHYSICAL_CLOSURE',
    planetCode:WORLD,generatorCommit:COMMIT,originalClimateInputAvailable:false,
    gridCells:G,gridDeg:1,workingCodeRef:'research/orogen-p3-flux-diagnostics-20261209',
    notes:[
        'Native landFrac and meanLandKm were used; meanKm reconstructed from final 10M regions, not pre-carve geometry.',
        'Native Tsl and P fields were compared at monthly 1-degree resolution.',
        'Only the experimental instrumented generator was executed; no canonical 10M data were changed.',
        'SW-OLR near zero is not proof of total energy closure; rain P-E is not a closed atmospheric water budget.',
        'Replay includes no explicit simulation of the full river-carving finish pipeline.',
    ],
    preprocessing:input.preprocessing,
    comparisons:comparison,
    water:r,energy:t,
    runtimeMs:Date.now()-started
};
fs.writeFileSync(outputPath,JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({
 status:'executed-approximate',classification:out.classification,
 comparisons:out.comparisons,water:out.water,energy:out.energy,runtimeMs:out.runtimeMs
},null,2));
