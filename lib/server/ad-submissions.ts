// Open Backup UI v1.5.0
import path from 'node:path'
import {RecoverySubmissions} from './recovery-submissions'
export {RecoverySubmissions as AdSubmissions}
export const adSubmissions=new RecoverySubmissions(path.join(process.cwd(),'data','ad-submissions'))
