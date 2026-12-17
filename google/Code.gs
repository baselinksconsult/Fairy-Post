// Run setup once from a standalone Apps Script project. Do not share editor access.
const questions=['Record ID','Type','Family number','Guest','Attending','Adults','Children','Food notes','Wish'];
const statusColumns=["Guest ID","Guest","WhatsApp","Email","Invitation","Verification","Method","Verified at","Last requested","Delivery","RSVP","Check-in","Adults","Children","Organiser notification","Provider status"];
function columnsFor(g){
 if(!g)return statusColumns.map(()=>"");
 const verified=!!(g.verified||g.device);
 return [g.id,g.name,g.phone,g.email,g.openedAt||verified?"Opened":"Created",verified?"Verified":"Unverified",g.verifiedVia||(verified?"whatsapp":""),g.verifiedAt?new Date(g.verifiedAt):"",g.requestedAt?new Date(g.requestedAt):"",g.delivery,g.rsvp?(g.rsvp.coming?"Confirmed":"Declined"):"Awaiting reply",g.status===3?"Checked in":"Awaiting arrival",g.rsvp?String(g.rsvp.adults):"",g.rsvp?String(g.rsvp.kids.length):"",g.notification,g.receipt].map(v=>v instanceof Date?v:safeText(v));
}
function setup(){
 const props=PropertiesService.getScriptProperties();
 if(!props.getProperty('BRIDGE_SECRET')||props.getProperty('BRIDGE_SECRET').length<32)throw new Error('First set BRIDGE_SECRET in Project Settings → Script properties.');
 let book,form;
 if(!props.getProperty('BOOK_ID')){
  book=SpreadsheetApp.create('The Fairy Post · Private guest list');
  props.setProperty('BOOK_ID',book.getId());
  book.getSheets()[0].setName('History').appendRow(['Time','Activity','Event data','Guest snapshot','Form delivery','Record ID']);
  book.getSheetByName('History').setFrozenRows(1);
 }else book=SpreadsheetApp.openById(props.getProperty('BOOK_ID'));
 if(!props.getProperty('FORM_ID')){
  form=FormApp.create('The Fairy Post · Replies and wishes');
  questions.forEach(q=>form.addTextItem().setTitle(q));
  form.setDestination(FormApp.DestinationType.SPREADSHEET,book.getId());
  form.setAllowResponseEdits(false).setPublishingSummary(false);
  props.setProperty('FORM_ID',form.getId());
 }else form=FormApp.openById(props.getProperty('FORM_ID'));
 const history=book.getSheetByName("History");
 const headers=history.getRange(1,7,1,statusColumns.length);
 const existing=headers.getValues()[0];
 if(existing.some((v,i)=>v&&v!==statusColumns[i]))throw Error("Check existing History columns G to V before adding guest status fields.");
 for(let i=0;i<statusColumns.length;i++){
   if(existing[i])continue;
   if(history.getLastRow()>1&&!history.getRange(2,7+i,history.getLastRow()-1,1).isBlank())throw Error("Existing guest data needs review.");
   history.getRange(1,7+i).setValue(statusColumns[i]);
 }
 console.log('Form editor '+form.getEditUrl());
 console.log('Private workbook '+book.getUrl());
}
function safeText(input){
 const text=String(input||'');
 return /^[\s]*[=+\-@]/.test(text)?"'"+text:text
}
function submitRecord(form,record,event,guest){
 const r=guest&&guest.rsvp;
 const fields=[record,event.kind,event.no,event.n,r?(r.coming?'Yes':'No'):'',r?String(r.adults):'',r?r.kids.map(k=>k.n).join(', '):'',r?r.notes:'',event.value];
 const response=form.createResponse();
 const items=form.getItems(FormApp.ItemType.TEXT);
 if(items.length!==questions.length)throw new Error('Unexpected form fields');
 fields.forEach((value,i)=>{
  const item=items[i].asTextItem();
  if(item.getTitle()!==questions[i])throw new Error('Unexpected field order');
  if(value!==''&&value!=null)response.withItemResponse(item.createResponse(safeText(value)));
 });
 response.submit();
}
function reply(body){return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON)}
// Read-only, paged export for migrating earlier History rows. Never accept guest mutations here.
function doPost(e){
 try{
  const p=PropertiesService.getScriptProperties();
  const body=JSON.parse(e.postData.contents);
  if(!body.secret||body.secret!==p.getProperty("BRIDGE_SECRET"))return reply({status:403,error:"Invalid connection."});
  const cmd=body.cmd;
  if(cmd.action!=="export"||!Number.isInteger(cmd.offset)||cmd.offset<0)return reply({status:400,error:"Invalid export."});
  const sheet=SpreadsheetApp.openById(p.getProperty("BOOK_ID")).getSheetByName("History");
  const count=Math.max(0,Math.min(100,sheet.getLastRow()-1-cmd.offset));
  const rows=count?sheet.getRange(2+cmd.offset,3,count,4).getValues().map(([event,guest,status,record])=>{
    const snapshot=guest?JSON.parse(guest):null;
    if(snapshot){delete snapshot.challenge;delete snapshot.challenges;delete snapshot.pendingOtp;}
    return {record,event:JSON.parse(event),snapshot};
  }):[];
  return reply({data:{rows}});
 }catch{return reply({status:503,error:"Could not export the guest list."});}
}
function syncRequest(props,body){
 const url=props.getProperty("SYNC_URL");
 if(!/^https:\/\/[^/]+\/api\/sync$/.test(url))throw Error("Check SYNC_URL");
 const r=UrlFetchApp.fetch(url,{method:"post",headers:{Authorization:"Bearer "+props.getProperty("BRIDGE_SECRET")},contentType:"application/json",payload:JSON.stringify(body),followRedirects:false,muteHttpExceptions:true});
 if(r.getResponseCode()!==200)throw Error("Sync failed. Check deployment and credentials.");
 return JSON.parse(r.getContentText());
}
// Use a single owner trigger. Record IDs make retried batches safe after lost acknowledgements.
function syncHistory(){
 const props=PropertiesService.getScriptProperties();
 const rows=syncRequest(props,{}).rows;
 if(!rows.length)return;
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(5000))return;
 const fresh=[];
 try{
 const sheet=SpreadsheetApp.openById(props.getProperty("BOOK_ID")).getSheetByName("History");
 const last=sheet.getLastRow();
 const ids=new Set(last>1?sheet.getRange(2,6,last-1,1).getValues().flat():[]);
 const values=[];
 for(const {record,event,snapshot} of rows){
 if(ids.has(record))continue;
 ids.add(record);
 const send=event.kind==="RSVP"||event.kind==="Wish";
 values.push([new Date(event.at),safeText(event.t),JSON.stringify(event),snapshot?JSON.stringify(snapshot):"",send?"Pending":"",record,...columnsFor(snapshot)]);
 fresh.push(event);
 }
 if(values.length)sheet.getRange(last+1,1,values.length,6+statusColumns.length).setValues(values);
 SpreadsheetApp.flush();
 }finally{lock.releaseLock();}
 syncRequest(props,{ack:rows.map(r=>r.record)});
 const team=props.getProperty("TEAM_EMAIL");
 if(team)for(const event of fresh)if(event.kind==="Note")MailApp.sendEmail(team,"The Fairy Post · Family note",event.value);
}
// Can be run manually or from a time-driven trigger. Skip responses already delivered.
function retryPending(){
 const lock=LockService.getUserLock();
 lock.waitLock(15000);
 try{
  const p=PropertiesService.getScriptProperties();
  const sheet=SpreadsheetApp.openById(p.getProperty('BOOK_ID')).getSheetByName('History');
  const pending=sheet.getDataRange().getValues().map((row,i)=>({row,i})).filter(x=>x.row[4]==='Pending');
  if(!pending.length)return;
  const form=FormApp.openById(p.getProperty('FORM_ID'));
  const sent=new Set(form.getResponses().map(r=>r.getItemResponses()[0].getResponse()));
  pending.slice(0,40).forEach(({row,i})=>{
   try{
   if(!sent.has(row[5]))submitRecord(form,row[5],JSON.parse(row[2]),row[3]?JSON.parse(row[3]):null);
   sheet.getRange(i+1,5).setValue('Sent');
   }catch{console.warn('Form record remains pending')}
  });
 }finally{SpreadsheetApp.flush();lock.releaseLock()}
}
