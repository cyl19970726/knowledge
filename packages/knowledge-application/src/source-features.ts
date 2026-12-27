import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {KnowledgeRef,SourceUpsert} from '@commerce/knowledge-contracts';
import {HeardFromSchema,KnownFeaturesSchema,PassageIdSchema,SourceFeaturesSchema,type Source,type SourceFeatures} from '@commerce/knowledge-contracts/v2';
import type {Principal,ReadContext} from './index.ts';
import type {CapabilityContext} from './sources.ts';

/** Only what the letters settle: text in the Latin alphabet, or a few Han characters, could be several languages. */
function languageOf(text:string):string|null{
  const count=(letters:RegExp)=>text.match(letters)?.length??0;
  const all=count(/\p{L}/gu),han=count(/\p{Script=Han}/gu),kana=count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  if(count(/\p{Script=Hangul}/gu)*2>all)return 'ko';
  if(kana*5>all)return 'ja';
  return han>=20&&han*2>all&&!kana?'zh':null;
}
/** The same words in another layout, width, case or punctuation give the same fingerprint. */
function fingerprintOf(text:string):string{
  const words=text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\p{Cc}\p{Cf}|`]+/gu,'');
  return createHash('sha256').update(words||text).digest('hex');
}
/** Under whose name a cell is filled, as the contract's `by` has it: the program, a model, or null for a person, who has no entry there. */
export type FeatureAuthor=NonNullable<SourceFeatures['by'][keyof SourceFeatures['by']]>|null;
/** A sender whose actor or model is not on file. Taken for no person and no program, so that whoever knows better can correct it. */
export const UNDECLARED:FeatureAuthor={model:'undeclared'};
export function authorOf(actor:Principal['actor']):FeatureAuthor{
  if(actor?.kind==='human')return null;
  if(actor?.kind==='service')return 'program';
  return actor?.model?{model:actor.model}:UNDECLARED;
}
/** What the sender says about a source. What it left out is nobody's word. */
export const reportedFeatures=({publisher,publishedAt}:Pick<SourceUpsert,'publisher'|'publishedAt'>):Pick<FeatureProposal['features'],'publisher'|'publishedAt'>=>
  ({...publisher!==null&&{publisher},...publishedAt&&{publishedAt:publishedAt.slice(0,10)}});
/**
 * The program answers for what it worked out from the text, and for leaving the rest open: null, `unknown` or empty, for a model to propose.
 * Publisher and day are the sender's word and stand under the sender's name. A publisher decides how many independent sources there are.
 */
export function firstFeatures(source:Pick<SourceUpsert,'publisher'|'publishedAt'>,text:string,sender:FeatureAuthor):SourceFeatures{
  const worked:SourceFeatures={language:languageOf(text),publishedAt:null,publisher:null,fingerprint:fingerprintOf(text),kind:'unknown',side:null,mentions:[],
    by:{language:'program',publishedAt:'program',publisher:'program',fingerprint:'program',kind:'program',side:'program',mentions:'program'}};
  return applyFeatures(worked,reportedFeatures(source),sender).features;
}

/** Only the cells that are named change. `model` is null when a person proposes. */
export const FeatureProposalSchema=z.strictObject({
  model:z.string().trim().min(1).max(200).nullable(),
  features:KnownFeaturesSchema,
  /** Null says that someone looked and the passage cannot be traced; it also takes back an earlier proposal. */
  heardFrom:z.array(z.strictObject({passage:PassageIdSchema,heardFrom:HeardFromSchema.nullable()})).max(5000)
    .refine(items=>new Set(items.map(item=>item.passage)).size===items.length,'Name each passage once'),
});
export type FeatureProposal=z.infer<typeof FeatureProposalSchema>;
export interface FeatureProposalResult {
  features:SourceFeatures;
  /** Cells and passages left as they were, because a person, or a program that knew, had settled them. */
  kept:string[];
}
/** Nobody has found anything out about this cell yet. */
export const isOpenCell=(value:unknown):boolean=>value===null||value==='unknown'||Array.isArray(value)&&!value.length;
/** Nobody but a person touches what a person settled. A model cannot replace what a program knew, nor can a program that does not know empty a cell. */
export function applyFeatures(current:SourceFeatures,proposed:FeatureProposal['features'],author:FeatureAuthor):FeatureProposalResult{
  const cells:Record<string,unknown>={...current},by:Record<string,unknown>={...current.by},kept:string[]=[];
  for(const [name,value] of Object.entries(proposed)){
    if(value===undefined)continue;
    if(author!==null&&(by[name]===undefined||!isOpenCell(cells[name])&&(author==='program'?isOpenCell(value):by[name]==='program'))){kept.push(name);continue;}
    cells[name]=value;
    if(author===null)delete by[name];else by[name]=author;
  }
  return {features:SourceFeaturesSchema.parse({...cells,by}),kept};
}

/** Features and `heardFrom` stand beside the source, outside its version: changing one invalidates nothing. */
export interface SourceFeaturePort {
  propose(context:CapabilityContext,sourceRef:KnowledgeRef,proposal:FeatureProposal,key:string):Promise<FeatureProposalResult>;
  /** Null unless the caller may read the managed copy itself. `passages` leaves the others out of the answer. */
  readSource(context:ReadContext,sourceRef:KnowledgeRef,passages?:readonly string[]):Promise<Source|null>;
  /** Those among these that `readSource` would not give the caller: closed to them, taken back, or not there. */
  unreadable(context:ReadContext,refs:readonly KnowledgeRef[]):Promise<KnowledgeRef[]>;
}
