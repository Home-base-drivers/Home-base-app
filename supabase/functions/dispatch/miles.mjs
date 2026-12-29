// The driver's own odometer readings (table odometer_readings), used by the app's miles log.
// db is the driver's own signed-in client, so row security decides whose rows these are.
const ID=/^[A-Za-z0-9-]{1,128}$/,KEEP_DAYS=400;
export const cleanReadings=rows=>(Array.isArray(rows)?rows:[]).slice(0,100).flatMap(r=>{
 const at=Date.parse(r?.readAt),odometer=Math.round(Number(r?.odometer)*10)/10;
 return ID.test(String(r?.readingId||''))&&Number.isFinite(at)&&at<=Date.now()+36e5&&odometer>0&&odometer<=2000000?[{reading_id:String(r.readingId),read_at:new Date(at).toISOString(),odometer,source:r.source==='manual'?'manual':'screenshot'}]:[];
});
export function makeMilesLog(db){
 const table=()=>db.from('odometer_readings'),ok=({data,error})=>{if(error)throw Object.assign(new Error('Your miles log did not answer. Try again in a moment.'),{code:'miles_unavailable'});return data;};
 return async({action,rows,id},userId)=>{
  if(action==='save'){
   const clean=cleanReadings(rows).map(r=>({...r,user_id:userId}));if(!clean.length||clean.length!==(rows||[]).length)throw Object.assign(new Error('That odometer reading could not be saved.'),{code:'bad_reading'});
   ok(await table().upsert(clean,{onConflict:'user_id,reading_id',ignoreDuplicates:true}));return{saved:clean.length};
  }
  if(action==='remove'){if(!ID.test(String(id||'')))throw Object.assign(new Error('That reading was not found.'),{code:'bad_reading'});ok(await table().delete().eq('user_id',userId).eq('reading_id',id));return{removed:true};}
  // Newest first, about a year: enough for every total the app shows.
  const data=ok(await table().select('reading_id,read_at,odometer,source').eq('user_id',userId).gte('read_at',new Date(Date.now()-KEEP_DAYS*864e5).toISOString()).order('read_at',{ascending:false}).limit(1000));
  return{readings:data.map(r=>({readingId:r.reading_id,readAt:r.read_at,odometer:Number(r.odometer),source:r.source}))};
 };
}
