import { z } from 'zod';
import { operationSchemas, type Operation } from '@/lib/security/workspace';
import { trustedGatewayUrl, trustedSiteOrigin } from '@/lib/security/policy';

export const runtime = 'nodejs';
const reply = (error:string,status:number) => Response.json({error},{status,headers:{'Cache-Control':'no-store'}});
const envelope = z.strictObject({operation:z.string(),payload:z.unknown()});

export async function POST(request:Request) {
  // Explicit bearer authentication, no cookie-to-identity conversion. Restrict
  // browser calls to the configured origin, never to a request Host header.
  let origin:string;
  try {origin=trustedSiteOrigin(process.env.NEXT_PUBLIC_SITE_URL,process.env.NODE_ENV!=='production');}
  catch{return reply('GATEWAY_UNAVAILABLE',503);}
  if(request.headers.get('origin')!==origin) return reply('FORBIDDEN',403);
  const authorization=request.headers.get('authorization')??'';
  if(!authorization.startsWith('Bearer ') || authorization.length>8200) return reply('UNAUTHENTICATED',401);
  if(request.headers.get('content-type')!=='application/json') return reply('INVALID_REQUEST',415);
  const key=process.env.GATEWAY_SHARED_KEY;
  const address=process.env.SECURITY_GATEWAY_URL;
  if(!key || key.length<32 || !address) return reply('GATEWAY_UNAVAILABLE',503);
  try {
    const target=trustedGatewayUrl(address,process.env.NODE_ENV!=='production',process.env.SECURITY_GATEWAY_PRIVATE_HTTP_HOST);
    const reader=request.body?.getReader(); if(!reader) return reply('INVALID_REQUEST',400);
    let size=0;const parts:Uint8Array[]=[];
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();return reply('INVALID_REQUEST',413);}parts.push(value);}
    const raw=Buffer.concat(parts).toString('utf8');
    const parsed=envelope.parse(JSON.parse(raw));
    if(!Object.hasOwn(operationSchemas,parsed.operation))return reply('INVALID_REQUEST',400);
    operationSchemas[parsed.operation as Operation].parse(parsed.payload);
    // Send the exact bounded bytes: Go also rejects duplicate JSON keys.
    const response=await fetch(new URL('/v1/workspace',target),{method:'POST',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json',Authorization:authorization,'X-Gateway-Key':key},body:raw,signal:AbortSignal.timeout(14000)});
    return new Response(response.body,{status:response.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  } catch(error) {
    return reply(error instanceof z.ZodError || error instanceof SyntaxError?'INVALID_REQUEST':'GATEWAY_UNAVAILABLE',error instanceof z.ZodError || error instanceof SyntaxError?400:503);
  }
}
