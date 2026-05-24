// CodeMirror CDN Loader
// Loads CodeMirror and its SQL mode from Local
(function() {
  'use strict';
  
  const scripts = [
    `./static/codemirror.min.js`,
    `./static/mode/sql.min.js`,
    `./static/show-hint.min.js`,
    `./static/sql-hint.min.js`,
    `./static/matchbrackets.min.js`,
    `./static/comment.min.js`
  ];
  
  let loadedCount = 0;
  
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = () => {
        loadedCount++;
        console.log(`Loaded: ${src} (${loadedCount}/${scripts.length})`);
        resolve();
      };
      script.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(script);
    });
  }
  
  // Load scripts sequentially
  async function loadAll() {
    try {
      for (const src of scripts) {
        await loadScript(src);
      }
      window.codeMirrorReady = true;
      window.dispatchEvent(new Event('codemirrorready'));
      console.log('All CodeMirror scripts loaded successfully');
    } catch (error) {
      console.error('Failed to load CodeMirror:', error);
    }
  }
  
  loadAll();
})();
