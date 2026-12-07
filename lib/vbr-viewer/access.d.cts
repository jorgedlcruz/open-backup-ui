// Open Backup UI v1.4.0
export const viewerPath: '/vbr-viewer'
export const viewerCookie: 'obui_vbr_viewer'
export function viewerOrigin(operator:URL,configured?:string):URL|null
export function viewerRoute(origin:URL,pathname:string,method:string,configured?:string):{allow?:boolean;deny?:boolean;redirect?:string}|null
