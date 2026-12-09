'use strict';
// A shortcut can ask the existing instance to show without loading credentials,
// opening another executor, or touching the long-lived installation lease.
function requestExistingWindow(app){
 const acquired=app.requestSingleInstanceLock();
 if(acquired)app.releaseSingleInstanceLock();
 app.exit(acquired?3:0);
}
module.exports={requestExistingWindow};
