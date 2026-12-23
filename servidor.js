/*
  VCO - Visor de Consultas Oracle
  --------------------------------------
  Lee el log que PuTTY escribe en tu PC, se queda SOLO con el último
  resultado y vacía el archivo para no acumular. Muestra el resultado
  en http://localhost:4000 y se actualiza solo.

  No conecta a Oracle. No instala nada. Solo usa lo que trae Node.js.

  Cómo arrancar:  doble clic en arrancar.bat  (o  node servidor.js)
*/

const http = require("http");
const fs   = require("fs");
const path = require("path");

// ======== CONFIGURACIÓN ========
// El log se busca junto a este programa (en la misma carpeta que servidor.js).
// Configura PuTTY para escribir su log en ESA carpeta, con el nombre sesion.log.
const LOG_FILE = path.join(__dirname, "sesion.log");
const HIST_FILE = path.join(__dirname, "historial-consultas.txt");  // histórico persistente (solo el texto)
const PORT     = 4000;        // puerto de la web (distinto del túnel)
const POLL_MS  = 800;         // cada cuánto revisa el archivo
const MUESTRA    = 2000;      // filas que se muestran en la web; si hay más, el completo va a un CSV
const MAX_FILAS  = 500000;    // tope de seguridad en memoria para el CSV completo
const MAX_LECTURA = 200 * 1024 * 1024;  // tope de bytes a leer de golpe (protección)
const VERSION  = "2.0";
// ================================

let estado = { headers: [], rows: [], numeric: [], consulta: "", mensaje: "", aviso: "", tipo: "", ts: 0 };
let procesado = 0;        // bytes ya leídos
let buffer = "";          // texto pendiente de analizar
let ultimaEscritura = 0;  // última vez que PuTTY escribió algo nuevo

// ---- lectura del log ----
function tick() {
  let st;
  try { st = fs.statSync(LOG_FILE); }
  catch (e) { return; }                 // aún no existe: esperamos
  if (st.size < procesado) { procesado = 0; buffer = ""; }   // el archivo se reinició
  if (st.size === procesado) return;    // sin novedades
  if (st.size - procesado > MAX_LECTURA) {   // llegada descomunal de golpe: no intentamos cargarla
    procesado = st.size; buffer = "";
    publicar([], [], "", "El resultado es enorme (más de 200 MB). Acota la consulta con un filtro (WHERE).");
    return;
  }
  let fd;
  try {
    fd = fs.openSync(LOG_FILE, "r");
    const len = st.size - procesado;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, procesado);
    // quitar caracteres de control/basura (un log corrupto puede traerlos) menos TAB, CR y LF
    buffer += buf.toString("utf8").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
    procesado = st.size;
    ultimaEscritura = Date.now();
  } catch (e) { return; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
  try { analizar(); }
  catch (e) {
    // ante cualquier fallo analizando, no tirar el programa: avisar y seguir
    buffer = "";
    publicar([], [], "", "No se pudo mostrar el resultado (puede ser demasiado grande). Acota la consulta con un filtro.");
  }
}

// ---- análisis del log ----
function limpiar(l){ return l.replace(/SQL>\s?/g, ""); }

function csvLinea(t){
  if (t === "") return false;
  if (/^[-\s]+$/.test(t)) return false;
  if (/^\d+\s+rows?\s+selected/i.test(t)) return false;
  if (/^"[^"]*"(\s*,\s*"[^"]*")*$/.test(t)) return true;            // campos todos entre comillas
  if (t.indexOf('"') !== -1 && t.indexOf(',') !== -1) return true;  // mezcla de texto y números
  if (/^-?[\d.,]+$/.test(t) && /\d/.test(t)) return true;          // fila solo numérica (p.ej. un COUNT)
  return false;
}

function capturarConsulta(lin, antesDe) {
  const cmd = [];
  let j = antesDe - 1, pasos = 0;
  while (j >= 0 && lin[j].trim() === "") j--;
  while (j >= 0 && pasos < 50) {
    const t = lin[j].trim();
    if (t === "" || /^(SET|DEFINE|COLUMN)\b/i.test(t) || csvLinea(t)) break;
    if (t.length > 5000) break;            // línea descomunal: no puede ser la consulta
    cmd.unshift(t);
    if (/^(SELECT|WITH|UPDATE|DELETE|INSERT|MERGE|COMMIT|ROLLBACK|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE)\b/i.test(t)) break;
    j--; pasos++;
  }
  let q = cmd.join(" ").replace(/\s+/g, " ").trim();
  if (q.length > 2000) q = q.slice(0, 2000) + "…";
  return q;
}

// histórico persistente de consultas (solo el texto). Se crea si no existe y se
// conserva entre sesiones; cada consulta nueva se añade al final.
let ultimaReg = "";
function registrarConsulta(q) {
  if (!q || q === ultimaReg) return;
  ultimaReg = q;
  const d = new Date();
  const ts = d.getFullYear() + "-" + p2(d.getMonth()+1) + "-" + p2(d.getDate()) +
             " " + p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds());
  try { fs.appendFileSync(HIST_FILE, "[" + ts + "] " + q + "\r\n"); } catch (e) {}
}

function vaciarBuffer() {
  // No truncamos el log mientras PuTTY lo tiene abierto: en Windows eso infla
  // el archivo y acaba colgando el programa. Solo soltamos lo ya analizado;
  // 'procesado' marca lo leído, así que solo se leerá lo nuevo. El log se
  // vacía al cerrar el programa y PuTTY lo reinicia en cada sesión.
  buffer = "";
}

function analizar() {
  if (buffer.indexOf("SQL>") === -1) return;
  const raw = buffer.split(/\r?\n/);
  const lin = raw.map(limpiar);

  // 1) ¿hay un bloque CSV (un resultado con datos)?
  let fin = -1, ini = -1;
  for (let i = lin.length - 1; i >= 0; i--) {
    if (csvLinea(lin[i].trim())) { if (fin === -1) fin = i; ini = i; }
    else if (fin !== -1) break;
  }

  if (fin !== -1) {
    let cerrado = false;
    for (let i = fin + 1; i < raw.length; i++) if (raw[i].indexOf("SQL>") !== -1) { cerrado = true; break; }
    if (!cerrado) return;
    const bloque = [];
    for (let i = ini; i <= fin; i++) bloque.push(lin[i].trim());
    construir(bloque, capturarConsulta(lin, ini));
    vaciarBuffer();
    return;
  }

  // 2) No hay tabla: SELECT sin filas, un DML (DELETE/UPDATE/INSERT/COMMIT) o un error.
  // La última sentencia es el último prompt "SQL>" seguido de un verbo (así no
  // confundimos la salida como "Commit complete." con un comando COMMIT).
  const VERBOS = "SELECT|WITH|UPDATE|DELETE|INSERT|MERGE|COMMIT|ROLLBACK|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE";
  const reCmd = new RegExp("SQL>\\s*((?:" + VERBOS + ")\\b.*)$", "i");
  let qStart = -1, cmdText = "";
  for (let i = raw.length - 1; i >= 0; i--) {
    const m = raw[i].match(reCmd);
    if (m) { qStart = i; cmdText = m[1].trim(); break; }
  }
  if (qStart === -1) return;

  // tiene que haber un prompt DESPUÉS (señal de que la sentencia terminó)
  let nextPrompt = -1;
  for (let i = qStart + 1; i < raw.length; i++) { if (raw[i].indexOf("SQL>") !== -1) { nextPrompt = i; break; } }
  if (nextPrompt === -1) return;

  // mensaje de estado (DML / commit / DDL) o de error entre la sentencia y el siguiente prompt
  let msg = "", tipo = "vacio";
  for (let i = qStart + 1; i < nextPrompt; i++) {
    const t = lin[i].trim();
    if (t === "") continue;
    if (/^(ORA-|SP2-|PLS-|TNS-)/i.test(t)) { msg = t; tipo = "error"; break; }
    if (/\brows?\s+(deleted|updated|inserted|merged)\b/i.test(t) ||
        /\brows?\s+created\b/i.test(t) ||
        /^commit complete/i.test(t) || /^rollback complete/i.test(t) ||
        /^(table|view|index|sequence|synonym|trigger|procedure|function|package|user|role)\s+(created|altered|dropped)/i.test(t)) {
      msg = t; tipo = "ok"; break;
    }
    if (/^no rows selected/i.test(t)) break;   // SELECT sin filas -> mensaje por defecto
  }

  const mensaje = tipo === "error" ? ("Error de Oracle: " + msg)
                : tipo === "ok"    ? msg
                : "No se encontró ningún registro para esta consulta (0 filas).";
  publicar([], [], cmdText, mensaje, "", tipo);
  vaciarBuffer();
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
// firma ligera (no serializa todas las filas: evita reventar con resultados enormes)
function firmaDe(headers, rows, consulta, mensaje, aviso){
  const r0 = rows.length ? rows[0].join("\u0001") : "";
  const rN = rows.length ? rows[rows.length - 1].join("\u0001") : "";
  return headers.join("\u0001") + "§" + rows.length + "§" + r0 + "§" + rN +
         "§" + (consulta || "") + "§" + (mensaje || "") + "§" + (aviso || "");
}
function publicar(headers, rows, consulta, mensaje, aviso, tipo){
  consulta = consulta || ""; if (consulta.length > 4000) consulta = consulta.slice(0, 4000) + "…";
  mensaje = mensaje || ""; aviso = aviso || ""; tipo = tipo || "";
  const firma = firmaDe(headers, rows, consulta, mensaje, aviso) + "§" + tipo;
  if (firma === ultimaFirma) return;
  ultimaFirma = firma;
  registrarConsulta(consulta);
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
  estado = { headers, rows, numeric, consulta, mensaje, aviso, tipo, ts: Date.now() };
}
function p2(n){ return (n < 10 ? "0" : "") + n; }
function campoCSVsrv(v, q){
  v = (v === undefined || v === null) ? "" : String(v);
  if (v.indexOf(";") !== -1 || v.indexOf('"') !== -1 || /[\r\n]/.test(v)) v = q + v.replace(/"/g, q + q) + q;
  return v;
}
// guarda el resultado completo en un CSV (por lotes, para no crear un texto gigante)
function guardarCSV(headers, rows){
  const d = new Date();
  const nombre = "consulta_" + d.getFullYear() + p2(d.getMonth()+1) + p2(d.getDate()) +
                 "_" + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds()) + ".csv";
  const ruta = path.join(__dirname, nombre);
  const q = String.fromCharCode(34);
  const fd = fs.openSync(ruta, "w");
  fs.writeSync(fd, "\ufeffsep=;\r\n");
  fs.writeSync(fd, headers.map(function(x){ return campoCSVsrv(x, q); }).join(";") + "\r\n");
  let buf = "";
  for (let i = 0; i < rows.length; i++) {
    buf += rows[i].map(function(x){ return campoCSVsrv(x, q); }).join(";") + "\r\n";
    if (buf.length > 1000000) { fs.writeSync(fd, buf); buf = ""; }
  }
  if (buf) fs.writeSync(fd, buf);
  fs.closeSync(fd);
  return nombre;
}

function construir(bloque, consulta){
  const headers = parseCSVLine(bloque[0], ",");
  let rows = bloque.slice(1).map(function(l){
    const r = parseCSVLine(l, ",");
    while (r.length < headers.length) r.push("");
    return r.slice(0, headers.length);
  });
  const total = rows.length;
  let aviso = "";
  if (total > MUESTRA) {
    const paraCsv = total > MAX_FILAS ? rows.slice(0, MAX_FILAS) : rows;
    let nombre = "";
    try { nombre = guardarCSV(headers, paraCsv); } catch (e) { nombre = ""; }
    if (nombre) {
      aviso = "Resultado grande: " + total + " filas. Aquí se muestran solo las primeras " + MUESTRA +
              " para que no se cuelgue. Resultado completo guardado en: " + nombre;
      if (total > MAX_FILAS) aviso += " (el CSV contiene las primeras " + MAX_FILAS + ")";
    } else {
      aviso = "Resultado grande: " + total + " filas. Se muestran las primeras " + MUESTRA +
              ". No se pudo guardar el CSV completo; acota la consulta con un filtro.";
    }
    rows = rows.slice(0, MUESTRA);
  }
  publicar(headers, rows, consulta, "", aviso);
}

// ---- vaciar el log al cerrar ----
function limpiarLogSalida(){ try { fs.truncateSync(LOG_FILE, 0); } catch (e) {} }
["SIGINT","SIGTERM","SIGBREAK","SIGHUP"].forEach(function(s){
  try { process.on(s, function(){ limpiarLogSalida(); process.exit(0); }); } catch (e) {}
});
process.on("exit", limpiarLogSalida);

// ---- web (solo loopback) ----
const PAGE = buildPage();
const FAVICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="f" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6366f1"/><stop offset="1" stop-color="#06b6d4"/></linearGradient></defs><rect width="120" height="120" rx="30" fill="url(#f)"/><circle cx="52" cy="54" r="24" fill="none" stroke="#fff" stroke-width="7"/><line x1="70" y1="72" x2="88" y2="90" stroke="#fff" stroke-width="9" stroke-linecap="round"/><rect x="42" y="48" width="22" height="4.5" rx="2.25" fill="#fff"/><rect x="42" y="57" width="16" height="4.5" rx="2.25" fill="#fff" opacity=".7"/></svg>';

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/ultimo")) {
    let cuerpo;
    try {
      cuerpo = JSON.stringify({
        headers: estado.headers, rows: estado.rows, numeric: estado.numeric,
        consulta: estado.consulta, mensaje: estado.mensaje, aviso: estado.aviso, tipo: estado.tipo, ts: estado.ts,
        version: VERSION, escritura: ultimaEscritura, logExiste: fs.existsSync(LOG_FILE)
      });
    } catch (e) {
      cuerpo = JSON.stringify({
        headers: [], rows: [], numeric: [], consulta: estado.consulta || "",
        mensaje: "El resultado es demasiado grande para mostrarlo. Acota la consulta con un filtro.",
        aviso: "", ts: Date.now(), version: VERSION, escritura: ultimaEscritura, logExiste: true
      });
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(cuerpo);
    return;
  }
  if (req.url.startsWith("/favicon.svg")) {
    res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" });
    res.end(FAVICON);
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(PAGE);
});
try { if (!fs.existsSync(HIST_FILE)) fs.writeFileSync(HIST_FILE, "# Historico de consultas - VCO (solo el texto de las consultas, sin datos)\r\n\r\n"); } catch (e) {}
server.listen(PORT, "127.0.0.1", () => {
  console.log("VCO en marcha: http://localhost:" + PORT + "  (version " + VERSION + ")");
  console.log("Vigilando: " + LOG_FILE);
  console.log("Para parar: cierra esta ventana o Ctrl+C (se vacia el log al salir)");
});
setInterval(tick, POLL_MS);

function buildPage(){
return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VCO · Visor de Consultas Oracle</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>
:root{--bg:#f4f6f8;--panel:#fff;--border:#c9d2dc;--border2:#9fb0c0;--head:#3a5a78;--row-alt:#eef3f8;--hover:#d7e8f7;--text:#1d2b38;--muted:#5a6b7a;--num:#0b5d1e;}
body.dark{--bg:#0f172a;--panel:#1e293b;--border:#334155;--border2:#475569;--head:#1e3a5f;--row-alt:#243449;--hover:#2d4463;--text:#e2e8f0;--muted:#94a3b8;--num:#86efac;}
*{box-sizing:border-box}
body{margin:0;font-family:"Segoe UI",Tahoma,Arial,sans-serif;background:var(--bg);color:var(--text);font-size:14px}
header{background:var(--head);color:#fff;padding:10px 16px;display:flex;align-items:center;gap:13px}
header .logo{flex:0 0 auto}
header h1{margin:0;font-size:16px}
header p{margin:2px 0 0;font-size:12px;opacity:.85}
header .right{margin-left:auto;display:flex;align-items:center;gap:10px}
.wrap{padding:14px 16px}
.bar{display:flex;gap:9px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
input[type=text]{padding:6px 8px;border:1px solid var(--border2);border-radius:5px;font-size:13px;background:var(--panel);color:var(--text)}
.btn{padding:6px 10px;border:1px solid var(--border2);border-radius:5px;font-size:13px;cursor:pointer;background:var(--head);color:#fff}
.btn2{padding:6px 10px;border:1px solid var(--border2);border-radius:5px;font-size:13px;cursor:pointer;background:var(--panel);color:var(--text)}
.btn:hover,.btn2:hover{filter:brightness(.96)}
.pill{display:inline-block;background:var(--row-alt);border:1px solid var(--border);border-radius:12px;padding:2px 9px;font-size:12px}
.dot{width:9px;height:9px;border-radius:50%;background:#bbb;display:inline-block;margin-right:6px}
.dot.on{background:#2e9e4f}
.sub{font-size:12px;color:var(--muted)}
#qbox,#histbox{margin:0 0 10px;padding:10px 12px;background:#0f172a;color:#cfe3ff;border-radius:6px;font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-word;overflow:auto;max-height:200px}
#histbox div{padding:4px 0;border-bottom:1px solid #223049;cursor:pointer}
#histbox div:last-child{border-bottom:none}
#histbox .h-t{color:#7fa8d8;font-size:11px}
.shell{overflow:auto;max-height:64vh;border:1px solid var(--border2);border-radius:5px;background:var(--panel)}
table{border-collapse:collapse;width:100%}
thead th{position:sticky;top:0;background:var(--head);color:#fff;padding:7px 10px;text-align:left;white-space:nowrap;cursor:pointer;border-right:1px solid #2c4760;user-select:none}
thead th .a{font-size:10px;opacity:.7;margin-left:5px}
thead th .i{display:block;font-size:10px;font-weight:400;opacity:.6}
tbody td{padding:5px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);white-space:nowrap}
tbody tr:nth-child(even){background:var(--row-alt)}
tbody tr:hover{background:var(--hover)}
td.num{text-align:right;font-family:Consolas,monospace;color:var(--num)}
td.nul{color:#aa5a00;font-style:italic}
.empty{padding:28px;text-align:center;color:var(--muted)}
.pager{display:flex;align-items:center;gap:10px;margin-top:8px;font-size:13px;color:var(--muted)}
footer{padding:10px 16px;font-size:12px;color:var(--muted);border-top:1px solid var(--border);margin-top:4px}
#toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#1e293b;color:#fff;padding:9px 16px;border-radius:8px;font-size:13px;opacity:0;transition:opacity .2s;pointer-events:none}
#toast.show{opacity:.95}
</style></head><body>
<header>
  <svg class="logo" width="40" height="40" viewBox="0 0 120 120"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6366f1"/><stop offset="1" stop-color="#06b6d4"/></linearGradient></defs><rect width="120" height="120" rx="30" fill="url(#lg)"/><circle cx="52" cy="54" r="24" fill="none" stroke="#fff" stroke-width="7"/><line x1="70" y1="72" x2="88" y2="90" stroke="#fff" stroke-width="9" stroke-linecap="round"/><rect x="42" y="48" width="22" height="4.5" rx="2.25" fill="#fff"/><rect x="42" y="57" width="16" height="4.5" rx="2.25" fill="#fff" opacity=".7"/></svg>
  <div><h1>Visor de Consultas Oracle</h1><p>Lanza la consulta en PuTTY y aparece aquí sola. Solo se guarda el último resultado.</p></div>
  <div class="right"><button class="btn2" onclick="toggleDark()" id="darkbtn">🌙 Oscuro</button></div>
</header>
<div class="wrap">
  <div class="bar">
    <span><span class="dot" id="dot"></span><span id="status">esperando…</span></span>
    <input type="text" id="search" placeholder="buscar en la tabla…" oninput="S.page=0;draw()">
    <button class="btn" onclick="descargarCSV()">Descargar CSV</button>
    <button class="btn2" onclick="copiarExcel()">Copiar para Excel</button>
    <button class="btn2" onclick="toggleQuery()" id="qbtn">Ver consulta</button>
    <button class="btn2" onclick="toggleHist()" id="histbtn">Historial</button>
    <button class="btn2" onclick="togglePaginar()" id="pagbtn">Paginar: no</button>
    <button class="btn2" onclick="togglePrep()" id="prepbtn">Preparar consulta</button>
    <button class="btn2" onclick="limpiar()">Limpiar</button>
    <span id="meta"></span>
  </div>
  <div id="aviso" style="display:none;margin:0 0 10px;padding:8px 12px;background:#fde68a;color:#7a5900;border-radius:6px;font-size:13px;font-weight:600"></div>
  <pre id="qbox" style="display:none"></pre>
  <div id="histbox" style="display:none"></div>
  <div id="prepbox" style="display:none;margin:0 0 10px;padding:10px 12px;background:var(--panel);border:1px solid var(--border2);border-radius:6px">
    <div style="font-size:12px;color:var(--muted);margin-bottom:6px">Escribe la consulta como quieras (varias líneas). El botón la pasa a <b>una sola línea</b> y la copia, lista para pegar en PuTTY.</div>
    <textarea id="preptxt" style="width:100%;min-height:90px;resize:vertical;font-family:Consolas,monospace;font-size:13px;padding:8px;border:1px solid var(--border2);border-radius:5px;background:var(--panel);color:var(--text)" placeholder="SELECT *&#10;FROM zy00&#10;WHERE matcle = 'X';"></textarea>
    <div style="margin-top:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button class="btn" onclick="copiarUnaLinea()">Convertir a una línea y copiar</button>
      <button class="btn2" onclick="document.getElementById(&quot;preptxt&quot;).value=&quot;&quot;;document.getElementById(&quot;prepout&quot;).textContent=&quot;&quot;;">Vaciar</button>
    </div>
    <div id="prepout" style="margin-top:6px;font-family:Consolas,monospace;font-size:12px;color:var(--muted);white-space:pre-wrap;word-break:break-word"></div>
  </div>
  <div class="sub" id="tiempos" style="margin-bottom:8px"></div>
  <div class="shell"><table id="grid"><tbody><tr><td class="empty">Esperando la primera consulta…</td></tr></tbody></table></div>
  <div class="pager" id="pager" style="display:none">
    <button class="btn2" onclick="irPagina(-1)">◀ Anterior</button>
    <span id="pageinfo"></span>
    <button class="btn2" onclick="irPagina(1)">Siguiente ▶</button>
  </div>
</div>
<footer>VCO · Visor de Consultas Oracle · versión <span id="ver">?</span> — herramienta local de solo lectura</footer>
<div id="toast"></div>
<script>
var S={headers:[],rows:[],numeric:[],consulta:"",mensaje:"",aviso:"",tipo:"",ts:0,sortCol:-1,sortDir:1,page:0,pageSize:200,hist:[],paginar:false};
try{S.hist=JSON.parse(localStorage.getItem("vco-hist")||"[]");}catch(e){S.hist=[];}
S.paginar=(localStorage.getItem("vco-pag")==="1");
if(localStorage.getItem("vco-dark")==="1"){document.body.classList.add("dark");}

function esc(s){return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function toNum(v){return parseFloat(String(v).trim().replace(/\\.(?=\\d{3}\\b)/g,"").replace(",","."));}
function hora(ms){if(!ms)return "—";var d=new Date(ms);return pad(d.getHours())+":"+pad(d.getMinutes())+":"+pad(d.getSeconds());}
function pad(n){return (n<10?"0":"")+n;}
function filtrar(){var f=(document.getElementById("search").value||"").toLowerCase();if(!f)return S.rows.slice();return S.rows.filter(function(row){return row.join(" ").toLowerCase().indexOf(f)!==-1;});}

function draw(){
  var t=document.getElementById("grid");
  var pager=document.getElementById("pager");
  if(!S.headers.length){
    var m=S.mensaje?S.mensaje:"Esperando la primera consulta…";
    var col=S.tipo==="ok"?"#15803d":(S.tipo==="error"?"#b91c1c":"#b45309");
    var ico=S.tipo==="ok"?"✔ ":(S.tipo==="error"?"✖ ":"⚠ ");
    var st=S.mensaje?(" style='font-size:17px;font-weight:700;color:"+col+"'"):"";
    t.innerHTML="<tbody><tr><td class=empty"+st+">"+(S.mensaje?ico:"")+esc(m)+"</td></tr></tbody>";
    document.getElementById("meta").innerHTML="";pager.style.display="none";return;
  }
  var fil=filtrar();
  var total=fil.length;
  var slice,pages=1,ini=0;
  if(S.paginar){
    pages=Math.max(1,Math.ceil(total/S.pageSize));
    if(S.page>=pages)S.page=pages-1; if(S.page<0)S.page=0;
    ini=S.page*S.pageSize;
    slice=fil.slice(ini,ini+S.pageSize);
  } else { slice=fil; }
  var h="<thead><tr>";
  for(var i=0;i<S.headers.length;i++){var ar=S.sortCol===i?(S.sortDir===1?"\\u25B2":"\\u25BC"):"";h+="<th onclick=sortBy("+i+")>"+esc(S.headers[i])+"<span class=a>"+ar+"</span><span class=i>"+(S.numeric[i]?"n\\u00famero":"texto")+"</span></th>";}
  h+="</tr></thead>";
  var b="<tbody>";
  if(slice.length===0){b+="<tr><td class=empty colspan="+S.headers.length+">"+(S.rows.length===0?"<span style='font-size:17px;font-weight:700;color:#b45309'>⚠ No se encontró ningún registro (0 filas).</span>":"Sin coincidencias.")+"</td></tr>";}
  for(var r=0;r<slice.length;r++){var row=slice[r];b+="<tr>";
    for(var c=0;c<S.headers.length;c++){var v=row[c];if(v===undefined||v===""){b+="<td class=nul>(vac\\u00edo)</td>";}else if(S.numeric[c]){b+="<td class=num>"+esc(v)+"</td>";}else{b+="<td>"+esc(v)+"</td>";}}
    b+="</tr>";}
  b+="</tbody>";
  t.innerHTML=h+b;
  var desde=total?ini+1:0, hasta=S.paginar?Math.min(ini+S.pageSize,total):total;
  document.getElementById("meta").innerHTML="<span class=pill>"+S.headers.length+" columnas</span> <span class=pill>"+total+" filas</span>";
  if(S.paginar&&pages>1){pager.style.display="flex";document.getElementById("pageinfo").textContent="Mostrando "+desde+"–"+hasta+" de "+total+"  ·  página "+(S.page+1)+" de "+pages;}
  else{pager.style.display="none";}
}
function irPagina(d){S.page+=d;draw();}
function togglePaginar(){S.paginar=!S.paginar;S.page=0;localStorage.setItem("vco-pag",S.paginar?"1":"0");document.getElementById("pagbtn").textContent="Paginar: "+(S.paginar?"sí":"no");draw();}
function sortBy(c){if(S.sortCol===c)S.sortDir*=-1;else{S.sortCol=c;S.sortDir=1;}var n=S.numeric[c],d=S.sortDir;
  S.rows.sort(function(a,b){var va=a[c]===undefined?"":a[c],vb=b[c]===undefined?"":b[c];if(n)return(toNum(va)-toNum(vb))*d;return String(va).localeCompare(String(vb),"es",{numeric:true})*d;});S.page=0;draw();}

function campoCSV(v,sep){v=(v===undefined||v===null)?"":String(v);if(v.indexOf(sep)!==-1||v.indexOf('"')!==-1||/[\\r\\n]/.test(v)){var q=String.fromCharCode(34);v=q+v.replace(/"/g,q+q)+q;}return v;}
function tabla(sep){var fil=filtrar();var out=[S.headers.map(function(x){return campoCSV(x,sep);}).join(sep)];for(var r=0;r<fil.length;r++){out.push(fil[r].map(function(x){return campoCSV(x,sep);}).join(sep));}return out;}
function descargarCSV(){
  if(!S.headers.length){aviso("No hay datos que exportar");return;}
  var csv="\\ufeffsep=;\\r\\n"+tabla(";").join("\\r\\n");
  var blob=new Blob([csv],{type:"text/csv;charset=utf-8;"});
  var url=URL.createObjectURL(blob);var a=document.createElement("a");var d=new Date();
  a.href=url;a.download="consulta_"+d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate())+"_"+pad(d.getHours())+pad(d.getMinutes())+pad(d.getSeconds())+".csv";
  document.body.appendChild(a);a.click();document.body.removeChild(a);setTimeout(function(){URL.revokeObjectURL(url);},1000);
}
function copiarExcel(){
  if(!S.headers.length){aviso("No hay datos que copiar");return;}
  var txt=tabla("\\t").join("\\r\\n");
  alPortapapeles(txt,"Copiado: ya puedes pegar en Excel");
}
function alPortapapeles(t,m){m=m||"Copiado";
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(function(){aviso(m);},function(){copiaFallback(t,m);});}
  else copiaFallback(t,m);
}
function copiaFallback(t,m){var ta=document.createElement("textarea");ta.value=t;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy");aviso(m||"Copiado");}catch(e){aviso("No se pudo copiar");}document.body.removeChild(ta);}
function togglePrep(){var b=document.getElementById("prepbox");var o=(b.style.display==="none"||b.style.display==="");b.style.display=o?"block":"none";document.getElementById("prepbtn").textContent=o?"Ocultar preparar":"Preparar consulta";if(o)document.getElementById("preptxt").focus();}
function copiarUnaLinea(){var t=(document.getElementById("preptxt").value||"").replace(/\\s+/g," ").trim();if(!t){aviso("Escribe una consulta primero");return;}document.getElementById("prepout").textContent=t;alPortapapeles(t,"Consulta copiada en una línea");}

function toggleQuery(){var b=document.getElementById("qbox");var o=(b.style.display==="none"||b.style.display==="");b.style.display=o?"block":"none";document.getElementById("qbtn").textContent=o?"Ocultar consulta":"Ver consulta";}
function toggleHist(){var b=document.getElementById("histbox");var o=(b.style.display==="none"||b.style.display==="");b.style.display=o?"block":"none";document.getElementById("histbtn").textContent=o?"Ocultar historial":"Historial";if(o)pintarHist();}
function pintarHist(){var b=document.getElementById("histbox");if(!S.hist.length){b.innerHTML="<div class=sub>Sin consultas todavía.</div>";return;}var h="";for(var i=0;i<S.hist.length;i++){h+="<div onclick='alPortapapeles("+JSON.stringify(JSON.stringify(S.hist[i].q))+")' title='clic para copiar'><span class=h-t>"+S.hist[i].t+"</span><br>"+esc(S.hist[i].q)+"</div>";}b.innerHTML=h;}
function addHist(q){if(!q)return;if(S.hist.length&&S.hist[0].q===q)return;S.hist.unshift({q:q,t:hora(Date.now())});if(S.hist.length>15)S.hist=S.hist.slice(0,15);try{localStorage.setItem("vco-hist",JSON.stringify(S.hist));}catch(e){}if(document.getElementById("histbox").style.display!=="none")pintarHist();}

function limpiar(){S.headers=[];S.rows=[];S.numeric=[];S.mensaje="";S.consulta="";S.aviso="";S.tipo="";S.page=0;draw();document.getElementById("qbox").textContent="";document.getElementById("tiempos").textContent="";document.getElementById("aviso").style.display="none";}

function toggleDark(){var d=document.body.classList.toggle("dark");localStorage.setItem("vco-dark",d?"1":"0");document.getElementById("darkbtn").textContent=d?"☀️ Claro":"🌙 Oscuro";}

var toastT;
function aviso(m){var t=document.getElementById("toast");t.textContent=m;t.classList.add("show");clearTimeout(toastT);toastT=setTimeout(function(){t.classList.remove("show");},1800);}

function poll(){fetch("/ultimo").then(function(r){return r.json();}).then(function(d){
  document.getElementById("dot").className="dot on";document.getElementById("status").textContent="conectado";
  document.getElementById("ver").textContent=d.version||"?";
  if(d.ts&&d.ts!==S.ts){
    S.headers=d.headers;S.rows=d.rows;S.numeric=d.numeric;S.consulta=d.consulta||"";S.mensaje=d.mensaje||"";S.aviso=d.aviso||"";S.tipo=d.tipo||"";S.ts=d.ts;S.sortCol=-1;S.page=0;draw();
    document.getElementById("qbox").textContent=S.consulta||"(consulta no disponible)";
    var av=document.getElementById("aviso");if(S.aviso){av.textContent="⚠ "+S.aviso;av.style.display="block";}else{av.style.display="none";}
    document.getElementById("tiempos").textContent="Última actualización: "+hora(d.ts)+"   ·   PuTTY escribió por última vez: "+hora(d.escritura)+(d.logExiste?"":"   ·   ⚠ no se encuentra el log");
    addHist(S.consulta);
  } else {
    document.getElementById("tiempos").textContent=(S.ts?("Última actualización: "+hora(S.ts)+"   ·   "):"")+"PuTTY escribió por última vez: "+hora(d.escritura)+(d.logExiste?"":"   ·   ⚠ no se encuentra el log");
  }
}).catch(function(){document.getElementById("dot").className="dot";document.getElementById("status").textContent="visor parado";});}

if(document.body.classList.contains("dark"))document.getElementById("darkbtn").textContent="☀️ Claro";
document.getElementById("pagbtn").textContent="Paginar: "+(S.paginar?"sí":"no");
setInterval(poll,1000);poll();
</script></body></html>`;
}
