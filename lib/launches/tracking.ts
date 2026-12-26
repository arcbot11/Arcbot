import type { LaunchDraft } from "./form";

export function awaitingLaunchAcceptance(draft:LaunchDraft, uncertainId:string|null){
  return uncertainId===draft.requestId&&!draft.run&&!["cancelled","completed"].includes(draft.status);
}
export function launchTrackingId(draft:LaunchDraft|null,uncertainId:string|null){
  const run=draft?.run;
  const metadataPending=run?.status==='completed'&&run.input?.portalVersion===9&&!['published','failed'].includes(run.metadata?.status??'pending');
  return uncertainId??(run?.status==="running"||metadataPending?draft!.requestId:null);
}

export function launchMetadataMessage(status?:string){
  return status==='failed'?'Your token is live. Artwork and links could not be updated on Argus. Retry the metadata update below; this does not create another token.':status==='published'?'Artwork and links are published on Argus.':'Your token is live. Artwork and links are updating on Argus.';
}
export function canStartNewLaunchDraft(draft:LaunchDraft,now:number){
  return draft.status==="cancelled"||draft.status==="completed"||draft.run?.status==="blocked"||
    (draft.expiresAt<=now&&draft.status!=="executing"&&draft.run?.status!=="running");
}
