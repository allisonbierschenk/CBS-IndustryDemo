// Creates the AI Usage & Spend Pulse metric definitions + default metrics on "Apex - AI Usage & Spend" (as the demo
// owner), then has every listed user follow them. Idempotent: reuses definitions with the same name.
// Usage: node pulse_setup.cjs <repo> <owner email> <follower email> [<follower email> …]
const path=require('path');const root=process.argv[2];
require(path.join(root,'node_modules/dotenv')).config({path:path.join(root,'.env')});
const {mintEmbedToken}=require(path.join(root,'server/lib/jwt.cjs'));
const S=process.env.TABLEAU_SERVER, site=process.env.TABLEAU_SITE;
const SCOPES=['tableau:content:read','tableau:insight_definitions_metrics:read','tableau:insight_metrics:read','tableau:insight_metrics:create','tableau:insight_metrics:update','tableau:insight_definitions:create','tableau:insight_definitions:update','tableau:metric_subscriptions:read','tableau:metric_subscriptions:create','tableau:viz_data_service:read','tableau:users:read'];
async function session(user, attrs){
  const {token}=mintEmbedToken({clientId:process.env.CONNECTED_APP_CLIENT_ID,secretId:process.env.CONNECTED_APP_SECRET_ID,secretValue:process.env.CONNECTED_APP_SECRET_VALUE,username:user,attributes:attrs||{},scopes:SCOPES});
  const r=await fetch(`${S}/api/3.27/auth/signin`,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({credentials:{jwt:token,site:{contentUrl:site}}})});
  const j=await r.json(); if(!r.ok) throw new Error(user+' signin '+JSON.stringify(j));
  const cookies={};for(const c of r.headers.getSetCookie?.()||[]){const [kv]=c.split(';');const i=kv.indexOf('=');cookies[kv.slice(0,i)]=kv.slice(i+1);}
  return {token:j.credentials.token, siteId:j.credentials.site.id, userId:j.credentials.user.id, cookies, pu:{id:user,email:user,attributes:attrs||{}}};
}
const {createPulseClient}=require(path.join(root,'server/lib/pulse.cjs'));
const pc=createPulseClient({server:S,site,clientId:process.env.CONNECTED_APP_CLIENT_ID,secretId:process.env.CONNECTED_APP_SECRET_ID,secretValue:process.env.CONNECTED_APP_SECRET_VALUE,attributeFor:(u)=>u.attributes||{}});
async function call(s, method, p, body, types){
  return pc.request(s.pu, method, p, body, types?{types:{contentType:types.ct,accept:types.acc}}:{});
}
async function call_old(s, method, p, body, types){
  const h={'X-Tableau-Auth':s.token,'Content-Type':types?.ct||'application/json',Accept:types?.acc||'application/json',Origin:S,Referer:S+'/'};
  const ck=Object.entries(s.cookies||{}).map(([k,v])=>k+'='+v).join('; ');if(ck)h.Cookie=ck;if(s.cookies?.['XSRF-TOKEN'])h['X-XSRF-Token']=decodeURIComponent(s.cookies['XSRF-TOKEN']);
  const r=await fetch(`${S}/api/-${p}`,{method,headers:h,body:body?JSON.stringify(body):undefined});
  for(const c of r.headers.getSetCookie?.()||[]){const [kv]=c.split(';');const i=kv.indexOf('=');s.cookies[kv.slice(0,i)]=kv.slice(i+1);}
  const t=await r.text(); if(!r.ok) throw Object.assign(new Error(`${method} ${p} ${r.status} ${t.slice(0,500)}`),{status:r.status});
  return t?JSON.parse(t):{};
}
async function vdsMeta(s, luid){
  const r=await fetch(`${S}/api/v1/vizql-data-service/read-metadata`,{method:'POST',headers:{'X-Tableau-Auth':s.token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({datasource:{datasourceLuid:luid}})});
  return (await r.json()).data;
}
const USERS=JSON.parse(require('fs').readFileSync(path.join(root,'server/data/users.json'),'utf8')).users.reduce((a,x)=>(a[x.email]=x.attributes,a),{});
const DEF_TYPE='application/vnd.tableau.metricqueryservice.v1.CreateDefinitionRequest+json';
const FMT={PERCENT:'NUMBER_FORMAT_TYPE_PERCENT',CURRENCY:'NUMBER_FORMAT_TYPE_CURRENCY',NUMBER:'NUMBER_FORMAT_TYPE_NUMBER'};
const DIMS=['Engagement Type','Service Line','Application','Provider','Model'];
const DEFS=[
 {ds:'tok',name:'AI Token Spend',field:'Cost',agg:'SUM',fmt:'CURRENCY',up:false,desc:'Spend on AI model tokens for the AI solutions Apex runs in your engagements, across OpenAI, Anthropic and Google, collected daily from each provider by MuleSoft connectors.',dims:DIMS},
 {ds:'tok',name:'AI Tokens Consumed',field:'Total Tokens',agg:'SUM',fmt:'NUMBER',up:true,desc:'Input + output tokens used by the AI solutions Apex runs in your engagements, collected daily by MuleSoft connectors.',dims:DIMS,units:['token','tokens']},
 {ds:'tok',name:'AI Hours Saved',field:'Hours Saved',agg:'SUM',fmt:'NUMBER',up:true,desc:'Analyst hours saved by the AI solutions Apex runs in your engagements.',dims:DIMS,units:['hour','hours']},
];
(async()=>{
  const owner=await session(process.argv[3]);
  const r=await fetch(`${S}/api/3.27/sites/${owner.siteId}/datasources?filter=name:eq:${encodeURIComponent(process.env.AI_DS_NAME||'Apex - AI Usage & Spend')}`,{headers:{'X-Tableau-Auth':owner.token,Accept:'application/json'}});
  const lu={tok:(await r.json()).datasources.datasource[0].id};
  console.log(lu);
  const meta={};
  const fname=(k,cap)=>{const f=meta[k].find(x=>x.fieldCaption===cap); if(!f) throw new Error('no field '+cap+' in '+k); return f.fieldName;};
  // existing definitions
  let existing=[],tok='';
  for(let i=0;i<50;i++){const j=await call(owner,'GET',`/pulse/definitions?page_size=100${tok?`&page_token=${encodeURIComponent(tok)}`:''}`);existing=existing.concat(j.definitions||[]);tok=j.next_page_token;if(!tok)break;}
  const out=[];
  for(const d of DEFS){
    let def=existing.find(x=>x.metadata.name===d.name && x.specification?.datasource?.id===lu[d.ds]);
    if(!def){
      const body={name:d.name,description:d.desc,specification:{datasource:{id:lu[d.ds]},basic_specification:{measure:{field:d.field,aggregation:`AGGREGATION_${d.agg}`},time_dimension:{field:'Date'},filters:d.filter?[{field:d.filter[0],operator:'OPERATOR_EQUAL',categorical_values:[{string_value:d.filter[1]}]}]:[]},is_running_total:false,temporality:'TEMPORALITY_OVER_TIME'},
        extension_options:{allowed_dimensions:d.dims,allowed_granularities:['GRANULARITY_BY_WEEK','GRANULARITY_BY_MONTH','GRANULARITY_BY_QUARTER','GRANULARITY_BY_YEAR'],offset_from_today:0},
        representation_options:{type:FMT[d.fmt],number_units:{singular_noun:d.units?.[0]||'',plural_noun:d.units?.[1]||''},sentiment_type:d.up?'SENTIMENT_TYPE_UP_IS_GOOD':'SENTIMENT_TYPE_DOWN_IS_GOOD',...(d.fmt==='CURRENCY'?{currency_code:'CURRENCY_CODE_USD'}:{})},
        insights_options:{show_insights:true,settings:[]},comparisons:{comparisons:[{compare_config:{comparison:'TIME_COMPARISON_PREVIOUS_PERIOD'},index:0},{compare_config:{comparison:'TIME_COMPARISON_YEAR_AGO_PERIOD'},index:1}]}};
      const r=await call(owner,'POST','/pulse/definitions',body,{ct:DEF_TYPE,acc:DEF_TYPE.replace('Request','Response')});
      def=r.definition||r; console.log('created',d.name,def.metadata.id);
    } else console.log('exists',d.name,def.metadata.id);
    const spec={measurement_period:{granularity:'GRANULARITY_BY_MONTH',range:'RANGE_LAST_COMPLETE'},comparison:{comparison:'TIME_COMPARISON_PREVIOUS_PERIOD'},filters:[]};
    const m=(await call(owner,'POST','/pulse/metrics:getOrCreate',{definition_id:def.metadata.id,specification:spec})).metric;
    if(d.goal) await call(owner,'PATCH',`/pulse/metrics/${m.id}`,{metric_id:m.id,specification:m.specification,goals:{target:d.goal}}).catch(e=>console.log('goal not set:',e.message.slice(0,120)));
    out.push({name:d.name,definitionId:def.metadata.id,metricId:m.id});
  }
  console.log(JSON.stringify(out));
  // followers
  for(const u of process.argv.slice(4)){
    const s=await session(u,USERS[u]);
    const subs=await call(s,'GET',`/pulse/subscriptions?user_id=${s.userId}&page_size=200`);
    const have=new Set((subs.subscriptions||[]).map(x=>x.metric_id));
    for(const o of out){ if(have.has(o.metricId)) continue; try{await call(s,'POST','/pulse/subscriptions',{metric_id:o.metricId,follower:{user_id:s.userId}});console.log(u,'follows',o.name);}catch(e){console.log(u,'follow failed',o.name,e.message.slice(0,200));} }
  }
})().catch(e=>{console.error(e.message);process.exit(1)});
