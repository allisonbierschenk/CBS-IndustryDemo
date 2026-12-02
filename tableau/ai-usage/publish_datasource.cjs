// Publishes a .tdsx to a Tableau project via REST (multipart/mixed), as the given user via the portal's connected app.
const fs=require('fs'),path=require('path');const root=process.argv[2];
require(path.join(root,'node_modules/dotenv')).config({path:path.join(root,'.env')});
const {mintEmbedToken}=require(path.join(root,'server/lib/jwt.cjs'));
const S=process.env.TABLEAU_SERVER, site=process.env.TABLEAU_SITE;
const [,, , user, file, name, projectId] = process.argv;
(async()=>{
 const {token}=mintEmbedToken({clientId:process.env.CONNECTED_APP_CLIENT_ID,secretId:process.env.CONNECTED_APP_SECRET_ID,secretValue:process.env.CONNECTED_APP_SECRET_VALUE,username:user,scopes:['tableau:datasources:create','tableau:datasources:overwrite','tableau:content:read']});
 const r=await fetch(`${S}/api/3.27/auth/signin`,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({credentials:{jwt:token,site:{contentUrl:site}}})});
 const c=(await r.json()).credentials;
 const boundary='kyndrylboundary'+Date.now();
 const xml=`<tsRequest><datasource name="${name.replace(/&/g,"&amp;")}"><project id="${projectId}"/></datasource></tsRequest>`;
 const head=Buffer.from(`--${boundary}\r\nContent-Disposition: name="request_payload"\r\nContent-Type: text/xml\r\n\r\n${xml}\r\n--${boundary}\r\nContent-Disposition: name="tableau_datasource"; filename="${path.basename(file)}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
 const tail=Buffer.from(`\r\n--${boundary}--\r\n`);
 const body=Buffer.concat([head,fs.readFileSync(file),tail]);
 const p=await fetch(`${S}/api/3.27/sites/${c.site.id}/datasources?overwrite=true&datasourceType=${path.extname(file).slice(1)}`,{method:'POST',headers:{'X-Tableau-Auth':c.token,'Content-Type':`multipart/mixed; boundary=${boundary}`,Accept:'application/json'},body});
 const t=await p.text();console.log(p.status,t.slice(0,600));
})().catch(e=>console.error(e));
