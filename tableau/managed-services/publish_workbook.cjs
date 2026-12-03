const fs=require('fs'),path=require('path');const root=process.argv[2];
require(path.join(root,'node_modules/dotenv')).config({path:path.join(root,'.env')});
const {mintEmbedToken}=require(path.join(root,'server/lib/jwt.cjs'));
const S=process.env.TABLEAU_SERVER, site=process.env.TABLEAU_SITE;
const [,, , user, file, name, projectId] = process.argv;
(async()=>{
 const {token}=mintEmbedToken({clientId:process.env.CONNECTED_APP_CLIENT_ID,secretId:process.env.CONNECTED_APP_SECRET_ID,secretValue:process.env.CONNECTED_APP_SECRET_VALUE,username:user,scopes:['tableau:workbooks:create','tableau:workbooks:update','tableau:content:read']});
 const r=await fetch(`${S}/api/3.27/auth/signin`,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({credentials:{jwt:token,site:{contentUrl:site}}})});
 const c=(await r.json()).credentials;
 const b='apxmswb'+Date.now();
 const xml=`<tsRequest><workbook name="${name.replace(/&/g,"&amp;")}" showTabs="false"><project id="${projectId}"/></workbook></tsRequest>`;
 const body=Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: name="request_payload"\r\nContent-Type: text/xml\r\n\r\n${xml}\r\n--${b}\r\nContent-Disposition: name="tableau_workbook"; filename="${path.basename(file)}"\r\nContent-Type: application/octet-stream\r\n\r\n`),fs.readFileSync(file),Buffer.from(`\r\n--${b}--\r\n`)]);
 const ext=path.extname(file).slice(1);
 const p=await fetch(`${S}/api/3.27/sites/${c.site.id}/workbooks?overwrite=true&workbookType=${ext}`,{method:'POST',headers:{'X-Tableau-Auth':c.token,'Content-Type':`multipart/mixed; boundary=${b}`,Accept:'application/json'},body});
 const t=await p.text();
 if(!p.ok){console.log(p.status,t.slice(0,1500));return;}
 const w=JSON.parse(t).workbook;console.log(p.status,w.id,w.contentUrl);
 const v=await (await fetch(`${S}/api/3.27/sites/${c.site.id}/workbooks/${w.id}/views`,{headers:{'X-Tableau-Auth':c.token,Accept:'application/json'}})).json();
 for(const x of v.views.view) console.log(x.id, x.name, x.contentUrl);
})().catch(e=>console.error(e));
