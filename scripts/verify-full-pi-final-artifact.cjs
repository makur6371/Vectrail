// Native release-operator check, read-only after final packaging/signing.
const path=require('node:path');const {verifyPackagedFullPiPlan,sourceContentSha256}=require('./check-full-pi-plan.cjs');
if(process.argv.length===3&&process.argv[2]==='--source-digest'){console.log(sourceContentSha256(path.resolve(__dirname,'..')));process.exit(0);}
const res=process.argv[2];if(process.argv.length!==3||!res||!path.isAbsolute(res))throw Error('Supply actual final mounted/extracted Resources directory absolute path');
console.log(JSON.stringify(verifyPackagedFullPiPlan(res),null,2));
