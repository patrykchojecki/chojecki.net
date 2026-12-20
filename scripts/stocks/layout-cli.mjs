import { allocationLayout } from './allocation.mjs';

// Jekyll passes the ranked weights for offline previews.
console.log(JSON.stringify(allocationLayout(JSON.parse(process.argv[2]))));
