// Keep both ends visible on narrow screens. All commands use the full ID.
export const workflowIdLabel=(id:string)=>id.length<=13 ? id : id.slice(0,5)+"…"+id.slice(-6);
