// A self-contained, fictional simulation. No persistence, identity, network,
// external service, real vehicle ID, or credential is used.
const fixture = [
  { id: "DEMO-01", name: "Model 3", color: "Pearl white", image: "vehicle_white_leftfacing@2x.png", thumbnail: "vehicle_white_thumbnail@2x.png", battery: 78, range: 214, online: true, locked: true, ready: false },
  { id: "DEMO-02", name: "Model Y", color: "Solid black", image: "vehicle_black_leftfacing@2x.png", thumbnail: "vehicle_black_thumbnail@2x.png", battery: 64, range: 178, online: false, locked: true, ready: false },
  { id: "DEMO-03", name: "Model 3", color: "Red multi-coat", image: "vehicle_red_leftfacing@2x.png", thumbnail: "vehicle_red_thumbnail@2x.png", battery: 92, range: 253, online: true, locked: true, ready: false },
];
const commandLabels = { wake: "Wake vehicle", lock: "Lock", unlock: "Unlock", ready: "Get ready", refresh: "Refresh status" };

export function createDemo() {
  return { connected: true, vehicles: fixture.map(v => ({...v})), selected: ["DEMO-01", "DEMO-02"], published: ["DEMO-01", "DEMO-02"], grants: [], booking: null, sequence: 1, codes: {}, activity: [] };
}
export function findVehicle(state, id) {
  const v = state.vehicles.find(vehicle => vehicle.id === id);
  if (!v) throw Error("Unknown demo vehicle.");
  return v;
}
function record(state, text) { state.activity.unshift(text); state.activity = state.activity.slice(0, 8); }
export function setConnection(state, connected) {
  state.connected = connected;
  if (!connected) { state.booking = null; state.grants = []; state.codes = {}; state.vehicles.forEach(v => { v.locked = true; v.ready = false; }); }
  record(state, connected ? "Demo Tesla account connected" : "Demo Tesla account disconnected");
}
export function toggleVehicle(state, id) {
  findVehicle(state,id);
  if (!state.connected) throw Error("Connect the demo account first.");
  state.selected = state.selected.includes(id) ? state.selected.filter(x => x !== id) : [...state.selected,id];
}
export function publishFleet(state) {
  if (!state.connected) throw Error("Connect the demo account first.");
  state.published = [...state.selected];
  record(state, "Sample fleet saved (" + state.published.length + " vehicles)");
}
export function runDemoCommand(state, id, command) {
  if (!state.connected) throw Error("Connect the demo account first.");
  const v = findVehicle(state,id);
  if (!state.selected.includes(id)) throw Error("Select this sample vehicle first.");
  if (!Object.hasOwn(commandLabels,command)) throw Error("Unknown demo action.");
  switch(command) {
    case "wake": v.online=true; break;
    case "lock": v.online=true; v.locked=true; v.ready=false; break;
    case "unlock": v.online=true; v.locked=false; v.ready=false; break;
    case "ready": v.online=true; v.locked=false; v.ready=true; break;
    case "refresh": break;
  }
  record(state, commandLabels[command] + " · " + v.name + " (simulated)");
  return v;
}
export function createCode(state,id,minutes) {
  if (!state.connected || !state.selected.includes(id)) throw Error("Select a connected sample vehicle first.");
  findVehicle(state,id);
  if (![30,60,120,240,1440].includes(minutes)) throw Error("Choose a demo access duration.");
  const code="DEMO-" + String(state.sequence++).padStart(4,"0");
  state.codes[id]={code,minutes};
  record(state, "Generated a fictional share code");
  return code;
}
export function redeemCode(state,value) {
  if (!state.connected) throw Error("Connect the demo account first.");
  const normalized=String(value).trim().toUpperCase();
  const pair=Object.entries(state.codes).find(([,c]) => c.code===normalized);
  if(!pair) throw Error("Use a demo code generated in this workspace.");
  const [id,{minutes}] = pair;
  if(state.grants.some(g=>g.id===id)) throw Error("This sample access is already active.");
  state.grants.push({id,minutes});
  delete state.codes[id];
  record(state,"Demo access granted · " + findVehicle(state,id).name);
}
export function revokeAccess(state,id) {
  state.grants=state.grants.filter(g=>g.id!==id);
  record(state,"Demo access revoked · " + findVehicle(state,id).name);
}
export function bookRide(state,id,minutes) {
  if(!state.connected || !state.published.includes(id)) throw Error("Choose an available sample vehicle.");
  if (state.booking) throw Error("End the active sample ride first.");
  if(![30,60,120,240].includes(minutes)) throw Error("Choose a ride duration.");
  findVehicle(state,id);
  state.booking={id,minutes};
  record(state,"Sample ride booked · " + findVehicle(state,id).name);
}
export function endRide(state) {
  if(!state.booking) return;
  const vehicle=findVehicle(state,state.booking.id);
  vehicle.locked=true; vehicle.ready=false;
  state.booking=null;
  record(state,"Sample ride ended");
}
