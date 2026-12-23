# VCO · Visor de Consultas Oracle

Herramienta local de **solo lectura** para ver en el navegador, en una tabla ordenada, los resultados que Oracle devuelve por PuTTY.

Las consultas se siguen lanzando en PuTTY igual que siempre; lo único nuevo es que el resultado se ve bien, en columnas, en una página web que existe solo en tu PC. **No modifica nada** en el servidor ni en Oracle, y no está publicada en internet.

## Cómo funciona (resumen)

1. Lanzas la consulta en PuTTY, como siempre.
2. PuTTY guarda lo que sale en pantalla en un archivo de tu PC (`sesion.log`).
3. El programa (`servidor.js`) lee ese archivo y muestra el resultado en la web.
4. La web se actualiza sola. Solo se muestra el último resultado.

## Requisitos

- **Node.js** instalado (versión LTS).
  - Desde https://nodejs.org (botón LTS, archivo `.msi`), o en PowerShell: `winget install OpenJS.NodeJS.LTS`
  - Comprobar: `node --version`
- **PuTTY** con acceso a la base.

## Instalación (una vez por PC)

1. Descarga los archivos de este repositorio (**Code → Download ZIP**) o clónalo.
2. Deja `servidor.js` y `arrancar.bat` juntos en una carpeta, por ejemplo `C:\Users\TU_USUARIO\Documents\ConsultasOracle`.
3. Configura PuTTY para que escriba el log en **esa misma carpeta**:
   - Carga tu sesión y pulsa **Load**.
   - **Session → Logging**:
     - Marca **Printable output**.
     - En **Log file name**, pon la ruta de la carpeta acabada en `\sesion.log`
       (por ejemplo `C:\Users\TU_USUARIO\Documents\ConsultasOracle\sesion.log`).
     - Elige **Always overwrite it**.
     - Marca **Flush log file frequently**.
   - Vuelve a **Session** y pulsa **Save**.

> No hay que editar `servidor.js`: busca el `sesion.log` en su propia carpeta. Basta con que PuTTY escriba el log ahí.

## Uso diario

1. Doble clic en `arrancar.bat`. Se abre una ventana negra (`VCO en marcha`) y, a los 2 segundos, el navegador en `http://localhost:4000`.
2. Conéctate con PuTTY y entra en `sql`.
3. Una vez dentro, pega estas tres líneas (preparan la salida):
   ```
   SET MARKUP CSV ON
   SET FEEDBACK ON
   SET PAGESIZE 50000
   ```
4. Lanza tus consultas. El resultado aparece solo en la web.
5. Al terminar, cierra la ventana negra y PuTTY.

## Qué puedes hacer en la web

- **Buscar** en la tabla (filtra las filas al escribir).
- **Ordenar** pulsando en las cabeceras.
- **Descargar CSV** (se abre en columnas en Excel).
- **Copiar para Excel**: copia la tabla al portapapeles para pegarla directa.
- **Ver consulta**: muestra el `SELECT` que lanzaste.
- **Historial**: los últimos `SELECT` lanzados (solo el texto).
- **Paginar**: opcional, de 200 en 200 (apagado por defecto).
- **Limpiar**: vacía la vista.
- **Modo oscuro**: botón arriba a la derecha.

## Resultados grandes

- Si una consulta trae más de **2.000 filas**, la web muestra las primeras 2.000 (para no colgarse) y **guarda el resultado completo** en un archivo `consulta_fecha_hora.csv` en la carpeta, con un aviso de dónde está.
- Descargar CSV y Copiar para Excel incluyen **todas** las filas (respetando el buscador), no solo la página que ves.

## Avisos de operaciones y errores

- Si una consulta no devuelve nada, sale un aviso claro: **"No se encontró ningún registro (0 filas)"**.
- Si lanzas un `UPDATE`, `DELETE` o `COMMIT`, el visor muestra la confirmación de Oracle en verde (p. ej. "5 rows updated.", "Commit complete.").
- Si Oracle da un error (`ORA-...`), sale en rojo.
- Para que aparezcan estos mensajes, en los `SET` iniciales usa `SET FEEDBACK ON` (no `OFF`).

> Recuerda: esta herramienta se pensó para **consultar** (solo lectura). Un `UPDATE`/`DELETE`/`COMMIT` modifica datos de producción y no se puede deshacer; hazlo con cuidado y, a ser posible, con una cuenta adecuada y no la compartida de administración.

## Recordatorios

- Los tres `SET` hay que repetirlos **cada vez que reconectas** PuTTY (se borran al cerrar la sesión).
- Todo esto **solo lee**; no toca el servidor ni Oracle.
- La web solo existe en tu PC; no está publicada.
- `sesion.log` lo crea PuTTY solo al conectarte (la carpeta sí debe existir antes).
- Los CSV grandes **quedan guardados** en la carpeta: guárdalos donde corresponda y bórralos cuando no los necesites.

## Nota de seguridad

La base contiene datos sensibles. Lo recomendable es pedir al DBA una **cuenta de solo lectura** (solo `CREATE SESSION` y `READ` sobre las vistas necesarias) para usarla con esta herramienta, en lugar de una cuenta con permisos de administración. Mantén este repositorio **privado**.
