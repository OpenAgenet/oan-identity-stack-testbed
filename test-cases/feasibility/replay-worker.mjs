// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { runtime } from './support.mjs';
// Verify the original signed message in a new OS process with the same durable replay DB.
process.once('message',async ({message,options,database})=>{
  const replay=new runtime.SqliteReplayStore(database);
  try {await runtime.verifyPinnedMessage(message,{...options,replay});process.send({accepted:true});}
  catch(error){process.send({accepted:false,code:error.message});}
  finally{replay.close();process.disconnect();}
});
