import {createChromeRankSourceController} from './source-controller.mjs';
const source=createChromeRankSourceController({chrome});
// Explicit action is required after installation or a disconnected browser.
// Startup/install never opens a tab or connects to the native host by itself.
chrome.action.onClicked.addListener(()=>{void source.toggle();});
