/**
 * SQL.js Loader
 * Dynamically loads SQL.js from CDN
 */

(function() {
    'use strict';

    // Load SQL.js from CDN
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.8.0/sql-wasm.js';
    script.async = true;
    
    script.onload = function() {
        console.log('SQL.js library loaded');
        window.sqlJsReady = true;
        window.dispatchEvent(new Event('sqljsready'));
    };
    
    script.onerror = function() {
        console.error('Failed to load SQL.js from CDN');
        alert('无法加载 SQL.js 库，请检查网络连接');
    };
    
    document.head.appendChild(script);
})();
