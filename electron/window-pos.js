// Persist SYNC + Debug window POSITIONS across exit/relaunch
// . SYNC size already persisted separately
// (window-size.json, viewport-based); Debug size stays exactly
// 800x480. Positions live in window-positions.json in userData:
//   { sync: {x, y}, debug: {x, y} }
// Restore is validated against the CURRENT displays so a window
// left on a since-unplugged monitor comes back reachable instead
// of lost off-screen.
const fs = require('fs');

function loadPositions(file) {
  try {
    const o = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (o && typeof o === 'object') ? o : {};
  } catch (e) { return {}; } // first run / corrupt -> defaults
}

function savePosition(file, key, pos) {
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return false;
  const all = loadPositions(file);
  all[key] = { x: Math.round(pos.x), y: Math.round(pos.y) };
  try { fs.writeFileSync(file, JSON.stringify(all)); return true; }
  catch (e) { return false; }
}

// pos: saved {x,y}; displays: [{x,y,width,height}] (work areas);
// w/h: window size. Returns a reachable {x,y} or null (use default
// placement). A position counts as reachable if the window would
// overlap some display by at least 40px wide and its top 40px
// (title bar) on screen; it is then clamped so the title bar and
// at least 100px of width stay grabbable on that display.
function validPosition(pos, displays, w, h) {
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
  if (!Array.isArray(displays) || !displays.length) return null;
  const x = Math.round(pos.x), y = Math.round(pos.y);
  for (const d of displays) {
    const overlapW = Math.min(x + w, d.x + d.width) - Math.max(x, d.x);
    const titleOn = y >= d.y && y < d.y + d.height;
    if (overlapW >= 40 && titleOn) {
      return {
        x: Math.min(Math.max(x, d.x - w + 100), d.x + d.width - 100),
        y: Math.min(Math.max(y, d.y), d.y + d.height - 40),
      };
    }
  }
  return null;
}

// Save win's position on move (debounced) and on close. Skips
// fullscreen/maximized/minimized states, whose bounds are not the
// windowed position the user left.
function trackWindowPosition(win, key, file) {
  let timer = null;
  const save = () => {
    if (!win || win.isDestroyed()) return;
    if ((win.isFullScreen && win.isFullScreen()) ||
        (win.isMaximized && win.isMaximized()) ||
        (win.isMinimized && win.isMinimized())) return;
    const b = win.getBounds();
    savePosition(file, key, { x: b.x, y: b.y });
  };
  win.on('move', () => { clearTimeout(timer); timer = setTimeout(save, 300); });
  win.on('close', save);
  return save;
}

module.exports = { loadPositions, savePosition, validPosition, trackWindowPosition };
