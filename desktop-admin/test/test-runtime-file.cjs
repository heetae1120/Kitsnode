'use strict';
const fs=require('node:fs');
// Program Files installations can forbid hard links even when the executable
// is readable. Keep the fixture byte-for-byte identical using a private copy.
module.exports=function stageTestNode(destination){
 try{fs.linkSync(process.execPath,destination);}
 catch(error){if(!['EPERM','EACCES','EXDEV'].includes(error.code))throw error;fs.copyFileSync(process.execPath,destination,fs.constants.COPYFILE_EXCL);}
};
