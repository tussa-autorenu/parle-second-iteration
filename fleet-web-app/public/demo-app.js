import { createDemo, findVehicle, setConnection, toggleVehicle, publishFleet, runDemoCommand, createCode, redeemCode, revokeAccess, bookRide, endRide } from "./demo-model.js";

let state=createDemo(), page="overview", toast="", toastError=false, tutorial=-1;
const app=document.querySelector("#app");
const nav=[["overview","Overview"],["fleet","Fleet"],["access","Access"],["book","Book a ride"]];
const descriptions={
  overview:"Your fleet, access and Tesla connection in one place.",
  fleet:"Choose your sample fleet and explore simulated vehicle controls.",
  access:"Create temporary demo access and manage sample grants.",
  book:"Explore the renter experience using a fictional booking."
};
const visibleVehicles=()=>state.connected?state.vehicles.filter(v=>state.selected.includes(v.id)):[];
const img=(file,alt,cls="")=>`<img class="${cls}" src="assets/${file}" alt="${alt}">`;
const badge=(text,tone="neutral")=>`<span class="badge ${tone}">${text}</span>`;
const btn=(text,action,kind="secondary",id="",extra="")=>`<button type="button" class="button ${kind}" data-action="${action}"${id? ` data-id="${id}"`:""} ${extra}>${text}</button>`;
const summary=(label,value,detail)=>`<article class="summary-card"><span>${label}</span><strong>${value}</strong><p>${detail}</p></article>`;
const heading=(title,detail,action="")=>`<div class="section-heading"><div><h2>${title}</h2><p>${detail}</p></div>${action}</div>`;

function connection() {
  return `<section class="panel connection"><div class="connection-left"><div class="tesla-icon">${img("Tesla%20logo@2x.png","Tesla")}</div><div><div class="inline"><h2>Tesla account</h2>${badge(state.connected?"Demo connected":"Not connected",state.connected?"success":"neutral")}</div><p>${state.connected?"3 fictional vehicles are available. No live connection.":"Connect a fictional account to explore the dashboard."}</p></div></div>${btn(state.connected?"Disconnect demo":"Connect demo",state.connected?"disconnect":"connect",state.connected?"secondary":"dark")}</section>`;
}
function vehicleCard(v) {
  return `<article class="panel vehicle-card"><div class="vehicle-top"><div><h3>${v.name}</h3><p class="mono">${v.id} · ${v.color}</p></div>${badge(v.online?"Online":"Asleep",v.online?"success":"neutral")}</div>${img(v.image,`Illustration of a ${v.color} Tesla`,"car-image")}<div class="telemetry"><div><span>Battery</span><strong>${v.battery}%</strong><progress value="${v.battery}" max="100" aria-label="Example battery charge"></progress></div><div><span>Range estimate</span><strong>${v.range} mi</strong></div><div><span>Lock status</span><strong>${v.locked?"Locked":"Unlocked"}</strong></div></div><div class="command-row">${btn("Wake","command","secondary",v.id,'data-command="wake"')}${btn("Lock","command","secondary",v.id,'data-command="lock"')}${btn("Unlock","command","secondary",v.id,'data-command="unlock"')}${btn(v.ready?"Ready ✓":"Get ready","command","primary",v.id,'data-command="ready"')}</div><div class="card-footer"><span>Simulated vehicle · ${v.ready?"Ready to drive (demo)":"No physical action"}</span>${btn("Refresh","command","text",v.id,'data-command="refresh"')}</div></article>`;
}
function controls() {
  const vehicles=visibleVehicles();
  return vehicles.length?`<section>${heading("Vehicle controls","Explore status and command responses on the sample vehicles.")}<div class="vehicle-grid">${vehicles.map(vehicleCard).join("")}</div></section>`:`<section class="empty panel"><h2>No sample vehicles selected</h2><p>${state.connected?"Choose vehicles under Fleet to show their simulated controls.":"Connect the demo account to get started."}</p>${btn(state.connected?"Manage fleet":"Connect demo",state.connected?"navigate":"connect","dark",state.connected?"fleet":"")}</section>`;
}
function overview() {
  return `<div class="summary-grid">${summary("Tesla",state.connected?"Connected":"Not linked",state.connected?"Demo connection":"Connect to explore")}${summary("Fleet",visibleVehicles().length,"Selected sample vehicles")}${summary("Temporary access",state.grants.length,"Active fictional grants")}${summary("Available to rent",state.connected?state.published.length:0,"Published sample inventory")}</div>${connection()}${controls()}${activity()}`;
}
function fleet() {
  return `${connection()}${state.connected?`<section>${heading("Choose your fleet","Select the fictional cars you want to manage or publish.",btn("Refresh","refresh-fleet"))}<div class="selector-grid">${state.vehicles.map(v=>`<button class="selector ${state.selected.includes(v.id)?"selected":""}" data-action="toggle" data-id="${v.id}" aria-pressed="${state.selected.includes(v.id)}">${img(v.thumbnail,v.name,"thumb")}<span><strong>${v.name}</strong><small>${v.id} · ${v.color}</small></span><span class="check">${state.selected.includes(v.id)?"✓":""}</span></button>`).join("")}</div><div class="panel save-row"><p>${state.selected.length} selected · ${state.published.length} published in the demo</p>${btn("Save fleet","save","primary")}</div></section>`:""}${controls()}`;
}
const durationOptions=(max=false)=>`<option value="30">30 minutes</option><option value="60" selected>1 hour</option><option value="120">2 hours</option><option value="240">4 hours</option>${max?'<option value="1440">24 hours</option>':""}`;
function access() {
  if(!state.connected) return connection();
  return `<div class="access-grid"><section class="panel redeem"><h2>Redeem a share code</h2><p>Enter a fictional code generated below to simulate temporary access.</p><label for="redeem-code">Demo share code</label><div class="input-row"><input id="redeem-code" placeholder="DEMO-0001" maxlength="16" autocomplete="off" spellcheck="false">${btn("Redeem","redeem","dark")}</div></section><section class="panel purple-panel"><h2>Share access, not passwords.</h2><p>Generate temporary permissions for selected sample vehicles. Nothing is sent to a Tesla account or another person.</p><span class="purple-tag">Demo only</span></section></div><section>${heading("Create temporary access","Select a vehicle and a duration to generate its sample code.")}<div class="vehicle-grid">${visibleVehicles().map(v=>`<article class="panel share-card"><div class="inline">${img(v.thumbnail,v.name,"thumb")}<div><h3>${v.name}</h3><p class="mono">${v.id}</p></div></div><label for="duration-${v.id}">Access duration</label><div class="input-row"><select id="duration-${v.id}">${durationOptions(true)}</select>${btn(state.codes[v.id]?"Regenerate":"Generate code","code","primary",v.id)}</div>${state.codes[v.id]?`<div class="code-box"><span>Fictional access code</span><strong class="mono">${state.codes[v.id].code}</strong><p>Redeem it in this demo to simulate a guest.</p></div>`:""}</article>`).join("")||'<div class="empty panel"><p>Select a vehicle in Fleet to generate a code.</p></div>'}</div></section><section>${heading("Active access","Fictional grants created in this session.")}<div class="panel grants">${state.grants.length?state.grants.map(g=>`<div class="grant"><div><strong>Demo guest</strong><p>${findVehicle(state,g.id).name} · ${g.minutes} min of example access</p></div>${badge("Active","success")}${btn("Revoke","revoke","secondary",g.id)}</div>`).join(""):'<p>No active grants yet. Generate and redeem a demo code above.</p>'}</div></section>`;
}
function booking() {
  if(!state.connected) return connection();
  const booking=state.booking;
  return `<section class="panel booking-hero"><div><h2>Book a ride</h2><p>Experience how a renter could select a vehicle, reserve time and end a ride. No vehicle, payment or reservation is real.</p></div>${badge("Simulation","neutral")}</section>${booking?`<section class="panel current-ride"><h2>Sample ride in progress</h2><p>${findVehicle(state,booking.id).name} · ${booking.minutes} minutes selected</p>${btn("End demo ride","end-ride","dark")}</section>`:`<section>${heading("Available vehicles","Published fictional vehicles from your demo fleet.")}<div class="vehicle-grid">${state.vehicles.filter(v=>state.published.includes(v.id)).map(v=>`<article class="panel vehicle-card"><div class="vehicle-top"><h3>${v.name}</h3>${badge("Available","success")}</div>${img(v.image,v.name,"car-image")}<p>${v.range} mi range · ${v.battery}% battery (sample)</p><label for="booking-${v.id}">Ride duration</label><div class="input-row"><select id="booking-${v.id}">${durationOptions()}</select>${btn("Book demo ride","book","primary",v.id)}</div></article>`).join("")||'<div class="panel empty"><p>No vehicles published. Save a fleet first.</p></div>'}</div></section>`}`;
}
function activity(){
  return `<section>${heading("Recent activity","Simulated actions in this session.")}<div class="panel activity">${state.activity.length?state.activity.map(x=>`<div class="activity-item"><span class="activity-icon">✓</span><span>${x}</span><span class="activity-type">Demo</span></div>`).join(""):'<p>No activity yet. Try one of the vehicle controls above.</p>'}</div></section>`;
}
const lessons=[
  ["overview","Welcome to Parle","This is an entirely offline simulation. You can navigate through fleet management without a login or a real Tesla account."],
  ["fleet","Select your fleet","Choose sample vehicles, save a fictional fleet and try the simulated controls."],
  ["access","Temporary access","Generate a demo share code, redeem it in this workspace and revoke the fictional grant."],
  ["book","Book a ride","Explore booking and ending a sample ride. There are no real reservations or payments."]
];
function render(){
  const title=nav.find(([key])=>key===page)[1];
  app.innerHTML=`<div class="shell"><aside class="sidebar"><div class="brand">${img("Parle_Logo.svg","Parle")}</div><div class="workspace-label">Workspace</div><nav aria-label="Workspace navigation">${nav.map(([key,label])=>`<button class="nav-item ${page===key?"active":""}" data-action="navigate" data-id="${key}" ${page===key?'aria-current="page"':""}>${label}</button>`).join("")}</nav><div class="sidebar-secondary">${btn("Quick tutorial","tutorial","text")}</div><div class="sidebar-bottom"><div class="profile"><div class="avatar">D</div><div><strong>Demo workspace</strong><p>Fictional account</p></div></div>${btn("Reset demo","reset","text")}</div></aside><div class="workspace"><header class="topbar"><div><strong>${title}</strong><p>${descriptions[page]}</p></div><div class="header-actions">${badge("Demo mode","purple")}${btn("Tutorial","tutorial")}${btn("Share access","navigate","primary","access")}<button type="button" class="button mobile-reset" data-action="reset">Reset</button></div></header><main><div class="page-intro"><h1>${page==="overview"?"Fleet overview":title}</h1><p>${descriptions[page]}</p></div><div class="notice" role="note"><strong>Interactive demo.</strong> All vehicles, account connections and actions are fictional. No live vehicle commands or customer information.</div><div class="toast ${toast?"":"hidden"} ${toastError?"error":""}" role="status">${toast}<button type="button" data-action="dismiss" aria-label="Dismiss notification">×</button></div><div class="page-content">${page==="fleet"?fleet():page==="access"?access():page==="book"?booking():overview()}</div></main></div></div>${tutorial>=0?`<div class="overlay"><section role="dialog" aria-modal="true" aria-label="Demo tutorial" class="panel tutorial"><span class="badge purple">Tutorial · ${tutorial+1} of ${lessons.length}</span><h2>${lessons[tutorial][1]}</h2><p>${lessons[tutorial][2]}</p><div class="tutorial-buttons">${btn("Skip","tutorial-close","text")}${btn("Back","tutorial-back","secondary","",tutorial===0?"disabled":"")}${btn(tutorial===lessons.length-1?"Finish":"Next","tutorial-next","primary")}</div></section></div>`:""}`;
}
function show(message,error=false){toast=message;toastError=error;render();}
function navigate(next){if(nav.some(([k])=>k===next)){page=next;toast="";render();window.scrollTo(0,0);}}
app.addEventListener("keydown", event=>{if(event.key==="Escape"&&tutorial>=0){tutorial=-1;render();}if(event.key==="Enter"&&event.target.id==="redeem-code"){const button=app.querySelector('[data-action="redeem"]');if(button)button.click();}});
app.addEventListener("click", event=>{
  const target=event.target.closest("button[data-action]");
  if(!target)return;
  const {action,id,command}=target.dataset;
  try{
    switch(action){
      case "navigate": navigate(id); break;
      case "connect": setConnection(state,true); show("Demo account connected."); break;
      case "disconnect": setConnection(state,false); show("Demo account disconnected."); break;
      case "toggle": toggleVehicle(state,id);render();break;
      case "save": publishFleet(state);show("Demo fleet saved. No vehicles have been published externally.");break;
      case "refresh-fleet": show("Sample fleet refreshed.");break;
      case "command": runDemoCommand(state,id,command);show("Simulation complete. No command was sent to a vehicle.");break;
      case "code": createCode(state,id,Number(document.querySelector("#duration-"+id).value));show("Fictional share code created.");break;
      case "redeem": redeemCode(state,document.querySelector("#redeem-code").value);show("Demo access granted.");break;
      case "revoke": revokeAccess(state,id);show("Demo access revoked.");break;
      case "book": bookRide(state,id,Number(document.querySelector("#booking-"+id).value));show("Sample ride started. No actual booking was made.");break;
      case "end-ride": endRide(state);show("Sample ride ended.");break;
      case "reset": state=createDemo();page="overview";tutorial=-1;show("Demo reset to its original sample data.");break;
      case "dismiss":toast="";render();break;
      case "tutorial": tutorial=0;page=lessons[0][0];render();break;
      case "tutorial-close":tutorial=-1;render();break;
      case "tutorial-back":if(tutorial>0){tutorial--;page=lessons[tutorial][0];render();}break;
      case "tutorial-next":if(tutorial===lessons.length-1){tutorial=-1;render();}else{tutorial++;page=lessons[tutorial][0];render();}break;
    }
  }catch(error){show(error.message,true);}
});
render();
