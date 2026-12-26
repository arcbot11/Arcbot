import {LaunchError} from './policy';

export function maskLaunchSpan(text:string,start:number,end:number){
  return text.slice(0,start)+' '.repeat(end-start)+text.slice(end);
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
      source=maskLaunchSpan(source,label.index!,start+quote[0].length);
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
    source=maskLaunchSpan(source,label.index!,start+end);
  }
  return {source,description};
}
export const launchOperativeText=(text:string)=>launchText(text).source;
export const launchDescriptionFromX=(text:string)=>launchText(text).description;
