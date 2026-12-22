# Visor de consultas Oracle

Herramienta local de **solo lectura** para ver en el navegador, en una tabla ordenada, los resultados que Oracle devuelve por PuTTY.

Las consultas se siguen lanzando en PuTTY igual que siempre; lo único nuevo es que el resultado se ve bien, en columnas, en una página web que existe solo en tu PC. **No modifica nada** en el servidor ni en Oracle, y no está publicada en internet.

## Cómo funciona (resumen)

1. Lanzas la consulta en PuTTY, como siempre.
2. PuTTY guarda lo que sale en pantalla en un archivo de tu PC (`sesion.log`).
3. El programa (`servidor.js`) lee ese archivo, muestra el resultado en la web y vacía el log.
4. La web se actualiza sola. Solo se guarda el último resultado.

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

> El programa busca el `sesion.log` en su propia carpeta, así que no hay que editar nada: basta con que PuTTY escriba el log ahí.

## Uso diario

1. Doble clic en `arrancar.bat`. Se abre una ventana negra (`Visor en marcha`) y, a los 2 segundos, el navegador en `http://localhost:4000`.
2. Conéctate con PuTTY y entra en `sql`.
3. Una vez dentro, pega estas tres líneas (preparan la salida):
   ```
   SET MARKUP CSV ON
   SET FEEDBACK OFF
   SET PAGESIZE 50000
   ```
4. Lanza tus consultas. El resultado aparece solo en la web, en una tabla donde puedes **buscar** (recuadro superior) y **ordenar** (pulsando en las cabeceras).
5. Con **Descargar CSV** guardas lo que ves (en columnas, listo para Excel).
6. Al terminar, cierra la ventana negra y PuTTY.

## Recordatorios

- Los tres `SET` hay que repetirlos **cada vez que reconectas** PuTTY (se borran al cerrar la sesión).
- Todo esto **solo lee**; no toca el servidor ni Oracle.
- La web solo existe en tu PC; no está publicada.
- `sesion.log` lo crea PuTTY solo al conectarte (la carpeta sí debe existir antes).
- Solo se guarda el último resultado: cada consulta nueva sustituye a la anterior y el log se vacía.
- El CSV descargado **sí** queda en tu disco: guárdalo donde corresponda y bórralo cuando no lo necesites.

## Nota de seguridad

La base contiene datos sensibles. Lo recomendable es pedir al DBA una **cuenta de solo lectura** (solo `CREATE SESSION` y `READ` sobre las vistas necesarias) para usarla con esta herramienta, en lugar de una cuenta con permisos de administración. Mantén este repositorio **privado**.
