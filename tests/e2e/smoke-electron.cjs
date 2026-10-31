const { app, dialog } = require('electron');
const { writeFileSync } = require('node:fs');
let quitTimer;
dialog.showErrorBox = (title, text) => { console.error('[smoke startup error]', title, text); app.exit(2); };
app.on('browser-window-created', (_event, win) => {
  win.webContents.on('console-message', e => { if(e.level >= 2) console.error('[renderer]',e.message); });
  win.webContents.on('preload-error', (_event, path, error) => console.error('[preload error]', path, error.message));
  win.webContents.on('did-fail-load', (_event, code, message) => console.error('[load error]',code,message));
  win.webContents.once('did-finish-load', async () => {
    try {
      await new Promise(r => setTimeout(r, 7000));
      const state = await win.webContents.executeJavaScript(`JSON.stringify({url:location.href,title:document.title,text:document.body.innerText.slice(0,3000),bridge:!!window.__TDS_DESKTOP__,desktop:document.documentElement.classList.contains('tds-desktop'),dragInset:getComputedStyle(document.documentElement).getPropertyValue('--tds-titlebar-inset'),nodeCount:document.querySelectorAll('#root *').length})`);
      console.log('[smoke state]',state);
      const machine = await win.webContents.executeJavaScript('window.__TDS_DESKTOP__.machine.getState()');
      console.log('[smoke machine]',JSON.stringify(machine));
      const png = await win.webContents.capturePage();
      writeFileSync('/tmp/taskhive-electron-smoke.png',png.toPNG());
      clearTimeout(quitTimer);
      app.quit();
    } catch(error) { console.error('[smoke failed]',error); app.exit(2); }
  });
});
quitTimer = setTimeout(() => { console.error('[smoke timeout]'); app.exit(3); }, 45000);
require('../../out/main/index.cjs');
