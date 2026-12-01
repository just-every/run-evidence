// Derive the source recipe from explicitly retained Base copy provenance.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const files=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(p=>p&&existsSync(p))
const copies=JSON.parse(readFileSync('base-copies.json','utf8')).copies
const reserved=p=>['edition.json','sources.lock.json'].includes(p)||p.startsWith('.edition/')
const demoWorkflow = '.github/workflows/run-demo.yml'
const mapped=new Set(),groups=new Map()
for(const copy of copies){
 if(copy.path.startsWith('migrations/'))continue
 // The workflow's publication copy and its edition comparison pin are tracked
 // separately. Use only the comparison mapping in the edition recipe.
 if(copy.path===demoWorkflow)continue
 const entries=groups.get(copy.revision)||[]
 for(const p of Object.keys(copy.files)){mapped.add(p);entries.push({path:p,originPath:copy.originPath+p.slice(copy.path.length)})}
 groups.set(copy.revision,entries)
}
// The font preload is an intentional edition adaptation; retain its Base origin
// without claiming the modified file is a byte-for-byte copy.
const adapted = 'src/base/font-head.ts'
const baseRevision = '4a7833932a723c203191e84f1de905d84e4cbf1c'
if (files.includes(adapted)) {
 mapped.add(adapted)
 const entries = groups.get(baseRevision) || []
 entries.push({ path: adapted, originPath: 'foundation/runtime/font-head.ts' })
 groups.set(baseRevision, entries)
}
// Retain the seed's adapted demo deployment workflow as a comparison origin.
mapped.add(demoWorkflow)
const workflowEntries = groups.get('11f94fec479228d71ba6d7dd6ea7796c0d42c544') || []
workflowEntries.push({path: demoWorkflow, originPath: 'export/run-demo.yml'})
groups.set('11f94fec479228d71ba6d7dd6ea7796c0d42c544', workflowEntries)
mapped.add('scripts/delivery/base/setup-manifest.mjs')
const deliveryEntries = groups.get('11f94fec479228d71ba6d7dd6ea7796c0d42c544') || []
deliveryEntries.push({path: 'scripts/delivery/base/setup-manifest.mjs', originPath: 'modules/delivery-producer/setup-manifest.mjs'})
groups.set('11f94fec479228d71ba6d7dd6ea7796c0d42c544', deliveryEntries)
const components=[...groups].map(([revision,mappings],index)=>({id:index?'runeditrun/base-history-'+revision.slice(0,7):'runeditrun/base',role:index?'module':'foundation',source:{kind:'local',paths:mappings.map(x=>x.path).sort(),origin:{repository:'https://github.com/runeditrun/base.git',revision,path:'.',paths:[...new Set(mappings.map(x=>x.originPath))].sort()},mappings:mappings.sort((a,b)=>a.path.localeCompare(b.path))}}))
components.push({id:'just-every/evidence',role:'edition',source:{kind:'local',paths:files.filter(p=>!reserved(p)&&!mapped.has(p)).sort()}})
writeFileSync('edition.json',JSON.stringify({schemaVersion:1,id:'just-every/evidence',identityKind:'project',toolchain:{id:'runeditrun/edition-authoring',version:'1.1.0'},parent:null,components},null,2)+'\n')
console.log('Updated Evidence source recipe.')
