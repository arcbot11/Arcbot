import { NextRequest } from 'next/server';
import { getAddress } from 'viem';
import { z } from 'zod';
import { websiteSession, WebError, json } from '@/lib/otc/http';
import { boundedJson, RequestBodyError } from '@/lib/bounded-json';
import { walletVestingLocks, runVestingRelease, resolveVestingRelease } from '@/lib/launches/vesting-service';
import { VestingError } from '@/lib/launches/vesting';
export const runtime='nodejs';
export const maxDuration=120;
function failure(error:unknown){
  if(error instanceof WebError)return json({error:error.message},error.status);
  if(error instanceof VestingError)return json({ok:false,error:error.message},400);
  if(error instanceof z.ZodError||error instanceof RequestBodyError)return json({error:'Invalid lock request.'},400);
  return json({error:'Lock status could not be confirmed. Retry the same release request or check wallet activity.'},503);
}
export async function GET(request:NextRequest){
  try{const session=await websiteSession(request),offset=z.coerce.number().int().min(0).max(100000).parse(request.nextUrl.searchParams.get('offset')??0);
    return json(await walletVestingLocks(getAddress(session.walletAddress),offset));
  }catch(error){return failure(error);}
}
export async function POST(request:NextRequest){
  try{const session=await websiteSession(request,true),body=z.object({requestId:z.string().uuid(),lockId:z.string().regex(/^(0|[1-9][0-9]{0,77})$/),action:z.literal('resolve').optional()}).strict().parse(await boundedJson(request,1024));
    const run=body.action==='resolve'?resolveVestingRelease:runVestingRelease;
    return json(await run(session.owner,getAddress(session.walletAddress),body.requestId,body.lockId));
  }catch(error){return failure(error);}
}
