'use strict';
// The shared React component lives outside this package. Resolve React through
// this package for every importing file so one renderer never gets two copies.
const path=require('node:path');
module.exports={name:'desktop-react',setup(build){build.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:require.resolve(args.path,{paths:[path.join(__dirname,'node_modules')]})}));}};
