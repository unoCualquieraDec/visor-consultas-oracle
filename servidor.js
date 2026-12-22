/*
  Visor automático de consultas Oracle
  --------------------------------------
  Lee el log que PuTTY escribe en tu PC, se queda SOLO con el último
  resultado y vacía el archivo para no acumular. Muestra el resultado
  en http://localhost:3000 y se actualiza solo.

  No conecta a Oracle. No instala nada. Solo usa lo que trae Node.js.

  Cómo arrancar:
    1) Abre PowerShell en la carpeta donde esté este archivo.
    2) Ejecuta:  node servidor.js
    3) Abre en el navegador:  http://localhost:3000

  Ajusta aquí abajo la ruta del log y el puerto si lo necesitas.
*/

const http = require("http");
const fs   = require("fs");
const path = require("path");

// ======== CONFIGURACIÓN ========
// El log se busca junto a este programa (en la misma carpeta que servidor.js).
// Configura PuTTY para escribir su log en ESA carpeta, con el nombre sesion.log.
// Así el mismo archivo sirve para todos sin tener que editar nada.
const LOG_FILE = path.join(__dirname, "sesion.log");
const PORT     = 4000;        // puerto de la web (distinto del túnel)
const POLL_MS  = 800;         // cada cuánto revisa el archivo
const VACIAR_LOG = true;      // true = borra el log tras leer cada resultado
// ================================

let estado = { headers: [], rows: [], numeric: [], ts: 0 };
let procesado = 0;   // bytes ya leídos
let buffer = "";     // texto pendiente de analizar

// ---- lectura del log ----
function tick() {
  let st;
  try { st = fs.statSync(LOG_FILE); }
  catch (e) { return; }                 // aún no existe: esperamos
  if (st.size < procesado) {            // el archivo se reinició
    procesado = 0; buffer = "";
  }
  if (st.size === procesado) return;    // sin novedades
  let fd;
  try {
    fd = fs.openSync(LOG_FILE, "r");
    const len = st.size - procesado;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, procesado);
    buffer += buf.toString("utf8");
    procesado = st.size;
  } catch (e) { return; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
  analizar();
}

// ---- analiza el log y extrae el ÚLTIMO resultado en formato CSV ----
// PuTTY pega "SQL>" al principio o en medio de algunas líneas: lo quitamos.
function limpiar(l){ return l.replace(/SQL>\s?/g, ""); }
// ¿la línea parece una fila CSV (cabecera o datos)?
function csvLinea(t){
  if (t === "") return false;
  if (/^[-\s]+$/.test(t)) return false;
  if (/^\d+\s+rows?\s+selected/i.test(t)) return false;
  if (/^"[^"]*"(\s*,\s*"[^"]*")*$/.test(t)) return true;            // campos todos entre comillas
  if (t.indexOf('"') !== -1 && t.indexOf(',') !== -1) return true;  // mezcla de texto y números
  if (/^-?[\d.,]+$/.test(t) && t.indexOf(',') !== -1) return true;  // fila solo numérica
  return false;
}

function analizar() {
  if (buffer.indexOf("SQL>") === -1) return;        // la consulta aún no ha terminado
  const raw = buffer.split(/\r?\n/);
  const lin = raw.map(limpiar);

  // busca el ÚLTIMO bloque contiguo de líneas CSV (la consulta más reciente)
  let fin = -1, ini = -1;
  for (let i = lin.length - 1; i >= 0; i--) {
    if (csvLinea(lin[i].trim())) { if (fin === -1) fin = i; ini = i; }
    else if (fin !== -1) break;
  }
  if (fin === -1) return;                            // todavía no hay un resultado CSV

  // solo es un resultado completo si hay un prompt DESPUÉS del bloque
  let cerrado = false;
  for (let i = fin + 1; i < raw.length; i++) {
    if (raw[i].indexOf("SQL>") !== -1) { cerrado = true; break; }
  }
  if (!cerrado) return;

  // la primera línea del bloque es la cabecera; el resto, las filas
  const bloque = [];
  for (let i = ini; i <= fin; i++) bloque.push(lin[i].trim());

  construir(bloque);

  // vaciar para no acumular; pase lo que pase, no reprocesar lo ya leído
  buffer = "";
  if (VACIAR_LOG) {
    try { fs.truncateSync(LOG_FILE, 0); procesado = 0; }
    catch (e) { /* PuTTY lo tiene abierto: se intentará más tarde */ }
  }
}

// ---- CSV -> tabla ----
function parseCSVLine(line, d) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') { if (line[i+1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else {
      if (ch === '"') q = true;
      else if (ch === d) { out.push(cur); cur = ""; }
      else cur += ch;
    }
  }
  out.push(cur);
  return out;
}
function esNum(v){ const s = String(v).trim(); return s !== "" && /^-?[\d.,]+$/.test(s) && /\d/.test(s); }

let ultimaFirma = "";
function construir(bloque){
  const headers = parseCSVLine(bloque[0], ",");
  const rows = bloque.slice(1).map(function(l){
    const r = parseCSVLine(l, ",");
    while (r.length < headers.length) r.push("");
    return r.slice(0, headers.length);
  });
  const firma = JSON.stringify([headers, rows]);
  if (firma === ultimaFirma) return;                // mismo resultado: no repintar
  ultimaFirma = firma;
  const numeric = [];
  for (let c = 0; c < headers.length; c++) {
    let all = true, any = false;
    for (let r = 0; r < rows.length; r++) {
      const v = rows[r][c];
      if (v === undefined || v === "") continue;
      any = true;
      if (!esNum(v)) { all = false; break; }
    }
    numeric[c] = any && all;
  }
  estado = { headers, rows, numeric, ts: Date.now() };
}

// ---- web (solo loopback) ----
const PAGE = buildPage();
const server = http.createServer((req, res) => {
  if (req.url.startsWith("/ultimo")) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(estado));
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(PAGE);
});
server.listen(PORT, "127.0.0.1", () => {
  console.log("Visor en marcha: http://localhost:" + PORT);
  console.log("Vigilando: " + LOG_FILE);
  console.log("Para parar: Ctrl+C");
});
setInterval(tick, POLL_MS);

function buildPage(){
  return [
'<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">',
'<meta name="viewport" content="width=device-width, initial-scale=1">',
'<title>Visor automático de consultas</title><style>',
':root{--bg:#f4f6f8;--panel:#fff;--border:#c9d2dc;--border2:#9fb0c0;--head:#3a5a78;--row-alt:#eef3f8;--hover:#d7e8f7;--text:#1d2b38;--muted:#5a6b7a;--num:#0b5d1e;}',
'*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI",Tahoma,Arial,sans-serif;background:var(--bg);color:var(--text);font-size:14px}',
'header{background:var(--head);color:#fff;padding:10px 16px}header h1{margin:0;font-size:16px}header p{margin:2px 0 0;font-size:12px;opacity:.85}',
'.wrap{padding:14px 16px}.bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px}',
'input[type=text]{padding:6px 8px;border:1px solid var(--border2);border-radius:5px;font-size:13px}',
'.pill{display:inline-block;background:#e3ecf5;border:1px solid var(--border);border-radius:12px;padding:2px 9px;font-size:12px;margin-right:6px}',
'.dot{width:9px;height:9px;border-radius:50%;background:#bbb;display:inline-block;margin-right:6px}.dot.on{background:#2e9e4f}',
'.shell{overflow:auto;max-height:70vh;border:1px solid var(--border2);border-radius:5px;background:var(--panel)}',
'table{border-collapse:collapse;width:100%}thead th{position:sticky;top:0;background:var(--head);color:#fff;padding:7px 10px;text-align:left;white-space:nowrap;cursor:pointer;border-right:1px solid #2c4760;user-select:none}',
'thead th .a{font-size:10px;opacity:.7;margin-left:5px}thead th .i{display:block;font-size:10px;font-weight:400;opacity:.6}',
'tbody td{padding:5px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);white-space:nowrap}',
'tbody tr:nth-child(even){background:var(--row-alt)}tbody tr:hover{background:var(--hover)}',
'td.num{text-align:right;font-family:Consolas,monospace;color:var(--num)}td.nul{color:#aa5a00;font-style:italic}',
'.empty{padding:28px;text-align:center;color:var(--muted)}',
'</style></head><body>',
'<header><h1>Visor automático de consultas Oracle</h1><p>Lanza la consulta en PuTTY y aparece aquí sola. Solo se guarda el último resultado.</p></header>',
'<div class="wrap"><div class="bar">',
'<span><span class="dot" id="dot"></span><span id="status">esperando…</span></span>',
'<input type="text" id="search" placeholder="buscar en la tabla…" oninput="draw()">',
'<button onclick="descargarCSV()" style="padding:6px 10px;border:1px solid var(--border2);border-radius:5px;background:var(--head);color:#fff;font-size:13px;cursor:pointer;">Descargar CSV</button>',
'<span id="meta"></span></div>',
'<div class="shell"><table id="grid"><tbody><tr><td class="empty">Esperando la primera consulta…</td></tr></tbody></table></div>',
'</div><script>',
'var S={headers:[],rows:[],numeric:[],ts:0,sortCol:-1,sortDir:1};',
'function esc(s){return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}',
'function toNum(v){return parseFloat(String(v).trim().replace(/\\.(?=\\d{3}\\b)/g,"").replace(",","."));}',
'function draw(){',
' var t=document.getElementById("grid");',
' if(!S.headers.length){t.innerHTML="<tbody><tr><td class=empty>Esperando la primera consulta…</td></tr></tbody>";document.getElementById("meta").innerHTML="";return;}',
' var h="<thead><tr>";',
' for(var i=0;i<S.headers.length;i++){var ar=S.sortCol===i?(S.sortDir===1?"\u25B2":"\u25BC"):"";h+="<th onclick=sortBy("+i+")>"+esc(S.headers[i])+"<span class=a>"+ar+"</span><span class=i>"+(S.numeric[i]?"n\u00famero":"texto")+"</span></th>";}',
' h+="</tr></thead>";',
' var f=(document.getElementById("search").value||"").toLowerCase();var b="<tbody>";var shown=0;',
' for(var r=0;r<S.rows.length;r++){var row=S.rows[r];if(f&&row.join(" ").toLowerCase().indexOf(f)===-1)continue;shown++;b+="<tr>";',
'  for(var c=0;c<S.headers.length;c++){var v=row[c];if(v===undefined||v===""){b+="<td class=nul>(vac\u00edo)</td>";}else if(S.numeric[c]){b+="<td class=num>"+esc(v)+"</td>";}else{b+="<td>"+esc(v)+"</td>";}}b+="</tr>";}',
' if(shown===0)b+="<tr><td class=empty colspan="+S.headers.length+">Sin coincidencias.</td></tr>";',
' b+="</tbody>";t.innerHTML=h+b;',
' document.getElementById("meta").innerHTML="<span class=pill>"+S.headers.length+" columnas</span><span class=pill>"+shown+" de "+S.rows.length+" filas</span>";',
'}',
'function sortBy(c){if(S.sortCol===c)S.sortDir*=-1;else{S.sortCol=c;S.sortDir=1;}var n=S.numeric[c],d=S.sortDir;',
' S.rows.sort(function(a,b){var va=a[c]===undefined?"":a[c],vb=b[c]===undefined?"":b[c];if(n)return(toNum(va)-toNum(vb))*d;return String(va).localeCompare(String(vb),"es",{numeric:true})*d;});draw();}',
'function pad(n){return (n<10?"0":"")+n;}',
'function csvCampo(v){v=(v===undefined||v===null)?"":String(v);if(/[";,\\r\\n]/.test(v)){var q=String.fromCharCode(34);v=q+v.replace(/"/g,q+q)+q;}return v;}',
'function descargarCSV(){',
' if(!S.headers.length){alert("No hay datos que exportar todavía.");return;}',
' var f=(document.getElementById("search").value||"").toLowerCase();',
' var lineas=[S.headers.map(csvCampo).join(";")];',
' for(var r=0;r<S.rows.length;r++){var row=S.rows[r];if(f&&row.join(" ").toLowerCase().indexOf(f)===-1)continue;lineas.push(row.map(csvCampo).join(";"));}',
' var csv="\\ufeffsep=;\\r\\n"+lineas.join("\\r\\n");',
' var blob=new Blob([csv],{type:"text/csv;charset=utf-8;"});',
' var url=URL.createObjectURL(blob);var a=document.createElement("a");var d=new Date();',
' a.href=url;a.download="consulta_"+d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate())+"_"+pad(d.getHours())+pad(d.getMinutes())+pad(d.getSeconds())+".csv";',
' document.body.appendChild(a);a.click();document.body.removeChild(a);setTimeout(function(){URL.revokeObjectURL(url);},1000);',
'}',
'function poll(){fetch("/ultimo").then(function(r){return r.json();}).then(function(d){',
' document.getElementById("dot").className="dot on";document.getElementById("status").textContent="conectado";',
' if(d.ts&&d.ts!==S.ts){S.headers=d.headers;S.rows=d.rows;S.numeric=d.numeric;S.ts=d.ts;S.sortCol=-1;draw();}',
'}).catch(function(){document.getElementById("dot").className="dot";document.getElementById("status").textContent="servidor parado";});}',
'setInterval(poll,1000);poll();',
'</script></body></html>'
  ].join("");
}
