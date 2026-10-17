// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import {createHost,read} from './g3-g4-host.mjs';
export async function createIdentityBackend(){
  const config=await read(process.env.OAN_LAB_IDENTITY_CONFIG),host=await createHost(config);
  if(config.fault)host.setFault(config.fault);
  return {capabilities:{contractVersion:1,profile:'oan-session-v1',workflow:true,requiresSidecar:false,businessProtection:false},
    call:(...args)=>host.tools.call(...args)};
}
export async function createToolHost(){
  const config=await read(process.env.OAN_LAB_IDENTITY_CONFIG);
  return (await createHost(config)).tools;
}
