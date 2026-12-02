// Downloads a published data source's .tds (no extract) so augment_tds.py can add calcs + RLS.
// Usage: node download_tds.cjs <repo> <owner email> <datasource name> <out.tds>
const fs=require('fs'),path=require('path');const root=process.argv[2];
require(path.join(root,'node_modules/dotenv')).config({path:path.join(root,'.env')});
const {mintEmbedToken}=require(path.join(root,'server/lib/jwt.cjs'));
const S=process.env.TABLEAU_SERVER, site=process.env.TABLEAU_SITE;
const [,, , user, name, out] = process.argv;
(async()=>{
 const {token}=mintEmbedToken({clientId:process.env.CONNECTED_APP_CLIENT_ID,secretId:process.env.CONNECTED_APP_SECRET_ID,secretValue:process.env.CONNECTED_APP_SECRET_VALUE,username:user,scopes:['tableau:content:read','tableau:datasources:download']});
 const c=(await (await fetch(`${S}/api/3.27/auth/signin`,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({credentials:{jwt:token,site:{contentUrl:site}}})})).json()).credentials;
 const ds=(await (await fetch(`${S}/api/3.27/sites/${c.site.id}/datasources?filter=name:eq:${encodeURIComponent(name)}`,{headers:{'X-Tableau-Auth':c.token,Accept:'application/json'}})).json()).datasources.datasource[0];
 const d=await fetch(`${S}/api/3.27/sites/${c.site.id}/datasources/${ds.id}/content?includeExtract=false`,{headers:{'X-Tableau-Auth':c.token}});
 const buf=Buffer.from(await d.arrayBuffer());
 console.log(d.status, ds.id, d.headers.get('content-type'), buf.length);
 if(buf.slice(0,2).toString()==='PK'){ fs.writeFileSync(out+'.zip',buf); console.log('zip → unzip it'); } else fs.writeFileSync(out,buf);
})().catch(e=>{console.error(e);process.exit(1)});
