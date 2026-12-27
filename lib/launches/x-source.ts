import {LaunchError} from './policy';

export function maskLaunchSpan(text:string,start:number,end:number){
  return text.slice(0,start)+text.slice(start,end).replace(/[^\r\n\u0085\u2028\u2029]/g,' ')+text.slice(end);
}

/** A connector belongs to a clause only after that whole clause is validated. */
export function maskLaunchClause(text:string,start:number,end:number){
  const connector=/\b(?:and|with)\s*$/i.exec(text.slice(0,start));
  return maskLaunchSpan(text,connector?.index??start,end);
}

// All launch settings use these same offsets. Quoted metadata and URLs can
// contain examples of financial instructions without authorizing them.
export function launchText(text:string){
  const quoted=[...text.matchAll(/"(?:\\.|[^"\\\r\n])*"|“[^”\r\n]*”|(?<![\p{L}\p{N}])'(?:\\.|[^'\\\r\n])*'|‘[^’\r\n]*’|https?:\/\/\S+/gu)];
  let source=text;
  for(const span of quoted)source=maskLaunchSpan(source,span.index!,span.index!+span[0].length);
  const ticker=/\b(?:ticker|symbol)\b/i.exec(source)?.index??-1;
  const labels=[...text.matchAll(/\b(?:description|desc)\b[ \t]*(?:(?::|=|is\b)[ \t]*)?/gi)]
    .filter(m=>!quoted.some(q=>m.index!>=q.index!&&m.index!<q.index!+q[0].length))
    .filter(m=>!/\b(?:no|without)\s*$/i.test(text.slice(0,m.index)))
    .filter(m=>ticker<0||m.index!>ticker||/[:=]|\bis\b/i.test(m[0]));
  if(labels.length>1)throw new LaunchError('METADATA','Specify one token description.');
  let description:string|undefined;
  for(const label of labels){
    const start=label.index!+label[0].length;
    const quote=quoted.find(q=>q.index===start&&!/^https?:/i.test(q[0]));
    if(quote){
      description=quote[0].slice(1,-1).trim();
      source=maskLaunchClause(source,label.index!,start+quote[0].length);
      continue;
    }
    if(/["“'‘]/.test(text[start]??''))throw new LaunchError('METADATA','Close the quoted description before adding launch settings.');
    const tail=text.slice(start);
    let end=tail.search(/[;\r\n]/);if(end<0)end=tail.length;
    // A following financial/metadata field must be outside the description.
    // At the beginning of a description the same words remain descriptive data.
    const financial=/[.,][ \t]*(?=(?:dev(?:eloper)?\s*(?:buy|purchase)|initial\s+buy|opening\s+buy|buy\s+(?:and\s+lock|\$|\d+)|snipe\s+(?:exempt|allowlist)|(?:buy|sell)\s+tax|(?:fee\s+|reward\s+)?allocation|(?:fee|reward)\s+split)\b)/i.exec(tail);
    const metadata=/(?:[.,][ \t]*|[ \t]+)(?=(?:website|site|twitter|telegram|pair(?:ed|ing)?|quote\s+(?:asset|token))\b)/i.exec(tail);
    for(const boundary of [financial,metadata])if(boundary&&boundary.index<end)end=boundary.index;
    description=tail.slice(0,end).trim().replace(/[.,]+$/,'');
    source=maskLaunchClause(source,label.index!,start+end);
  }
  return {source,description};
}
export const launchOperativeText=(text:string)=>launchText(text).source;
export const launchDescriptionFromX=(text:string)=>launchText(text).description;

/** Mask explicit token identifiers without hiding any numeric purchase clause. */
export function withoutLaunchIdentifiers(text:string){
  let source=launchOperativeText(text);
  const labels=[...source.matchAll(/\b(?:ticker|symbol)\b\s*(?:(?:should|will)\s+be\b|is\b|=|:)?\s*\$?[\p{L}\p{N}]{1,16}(?![\p{L}\p{N}])/giu)];
  // Only a bounded name immediately before a ticker label is unambiguous here.
  // Currency amounts, percentage instructions and explicit purchase clauses
  // must remain visible even if the author placed them before the ticker.
  const name=/\b(?:launch|create|deploy)\s+([\p{L}\p{N}][\p{L}\p{N} _'’.-]{0,60}?)\s+(?:(?:with|and)\s+(?:the\s+)?)?(?:ticker|symbol)\b/iu.exec(source);
  if(name&&!/\d|\b(?:dev(?:eloper)?|initial|opening)\s*(?:buy|purchase)\b|\bbuy\s+and\s+lock\b|\bpurchase\b/i.test(name[1])){
    const start=name.index+name[0].indexOf(name[1]);
    source=maskLaunchSpan(source,start,start+name[1].length);
  }
  for(const span of labels)source=maskLaunchSpan(source,span.index!,span.index!+span[0].length);
  for(const span of [...source.matchAll(/\$[a-z][a-z0-9]{0,15}\b/gi)])source=maskLaunchSpan(source,span.index!,span.index!+span[0].length);
  return source;
}
